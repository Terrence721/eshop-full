var builder = DistributedApplication.CreateBuilder(args);

// One Postgres server, 4 logical databases - matches upstream's own real resource graph
// (confirmed via earlier research in todo.md). ankane/pgvector, not the default postgres
// image, since Catalog.API's CatalogContext requires the vector extension.
var postgres = builder.AddPostgres("postgres")
    .WithImage("ankane/pgvector", "latest")
    .WithLifetime(ContainerLifetime.Persistent);
var catalogDb = postgres.AddDatabase("catalogdb");
var identityDb = postgres.AddDatabase("identitydb");
var orderingDb = postgres.AddDatabase("orderingdb");
var webhooksDb = postgres.AddDatabase("webhooksdb");

var redis = builder.AddRedis("redis")
    .WithLifetime(ContainerLifetime.Persistent);

// Named "eventbus" to match every service's existing GetConnectionString("eventbus") /
// AddKafkaEventBus("eventbus") call -- zero appsettings.json changes needed anywhere.
var eventBus = builder.AddKafka("eventbus")
    .WithLifetime(ContainerLifetime.Persistent);

// Local embeddings for Catalog.API's semantic search. "embedding" is the connection name
// Catalog.API's own AddOllamaApiClient("embedding") call already expects. all-minilm produces
// 384-dim embeddings, matching the Catalog table's own "vector(384)" column exactly.
var ollama = builder.AddOllama("ollama")
    .WithLifetime(ContainerLifetime.Persistent);
var embeddingModel = ollama.AddModel("embedding", "all-minilm");

// Pre-creates every subscribed Kafka topic (13 total, confirmed against every real
// AddSubscription<T,...>() call in the solution) before any consumer starts, instead of relying
// on auto.create.topics.enable: eliminates the one-time "Subscribed topic not available" error
// every consumer previously hit on its first Consume() call against a fresh broker (harmless --
// AllowAutoCreateTopics already made it self-recovering -- but genuinely avoidable noise, and
// explicit topic provisioning is the better practice regardless). Exits once done; only the 6
// projects that actually subscribe to something wait for it -- OrderProcessor has zero
// subscriptions, so it never hits this in the first place.
var kafkaTopicSeeder = builder.AddDotnetProject("kafka-topic-seeder", "../KafkaTopicSeeder/KafkaTopicSeeder.csproj")
    .WithReference(eventBus, connectionName: "eventbus")
    .WaitFor(eventBus);

var identityApi = builder.AddDotnetProject("identity-api", "../Identity.API/Identity.API.csproj")
    .WithReference(identityDb)
    .WaitFor(postgres);

// WaitFor(embeddingModel) is required, not optional -- live-verified: without it, seeding ran
// before Ollama's image finished pulling, and CatalogContextSeed's embedding-generation call
// threw an unhandled exception that crashed the whole process (startup-time seeding has no
// retry/resilience around that call).
var catalogApi = builder.AddDotnetProject("catalog-api", "../Catalog.API/Catalog.API.csproj")
    .WithReference(catalogDb)
    .WithReference(eventBus, connectionName: "eventbus")
    .WithReference(embeddingModel, connectionName: "embedding")
    .WithEnvironment("OllamaEnabled", "true")
    .WaitFor(postgres)
    .WaitFor(eventBus)
    .WaitFor(embeddingModel)
    .WaitFor(kafkaTopicSeeder);

// Identity__Url feeds AddDefaultAuthentication's JWT bearer Authority (eShop.ServiceDefaults) --
// live-verified as a real pre-existing gap: appsettings.json's own "Identity" section never had a
// "Url" value (only "Audience"), since no real Identity.API instance existed to point at before
// now.
var basketApi = builder.AddDotnetProject("basket-api", "../Basket.API/Basket.API.csproj")
    .WithReference(redis)
    .WithReference(eventBus, connectionName: "eventbus")
    .WithReference(identityApi)
    .WithEnvironment("Identity__Url", identityApi.GetEndpoint("http"))
    .WaitFor(redis)
    .WaitFor(eventBus)
    .WaitFor(identityApi)
    .WaitFor(kafkaTopicSeeder);

var orderingApi = builder.AddDotnetProject("ordering-api", "../Ordering.API/Ordering.API.csproj")
    .WithReference(orderingDb)
    .WithReference(eventBus, connectionName: "eventbus")
    .WithReference(identityApi)
    .WithEnvironment("Identity__Url", identityApi.GetEndpoint("http"))
    .WaitFor(postgres)
    .WaitFor(eventBus)
    .WaitFor(identityApi)
    .WaitFor(kafkaTopicSeeder);

// Overrides appsettings.json's own stale hardcoded "Identity:Url" (a fixed dev port from before
// this project existed) with the real dashboard-assigned one.
var webhooksApi = builder.AddDotnetProject("webhooks-api", "../Webhooks.API/Webhooks.API.csproj")
    .WithReference(webhooksDb)
    .WithReference(eventBus, connectionName: "eventbus")
    .WithReference(identityApi)
    .WithEnvironment("Identity__Url", identityApi.GetEndpoint("http"))
    .WaitFor(postgres)
    .WaitFor(eventBus)
    .WaitFor(identityApi)
    .WaitFor(kafkaTopicSeeder);

// Upstream's own comment, preserved: "wait for the orderingApi to be ready because that
// contains the EF migrations" -- OrderProcessor reads the same orderingdb directly via raw
// ADO.NET/Npgsql, with no migrations of its own.
var orderProcessor = builder.AddDotnetProject("order-processor", "../OrderProcessor/OrderProcessor.csproj")
    .WithReference(orderingDb)
    .WithReference(eventBus, connectionName: "eventbus")
    .WaitFor(orderingApi);

var paymentProcessor = builder.AddDotnetProject("payment-processor", "../PaymentProcessor/PaymentProcessor.csproj")
    .WithReference(eventBus, connectionName: "eventbus")
    .WaitFor(eventBus)
    .WaitFor(kafkaTopicSeeder);

// BasketUrl/YARP cluster destinations resolve "basket-api"/"catalog-api"/"ordering-api" via
// WithReference + Microsoft.Extensions.ServiceDiscovery.Yarp's destination resolver (already
// wired in WebBFF itself). IdentityUrl is WebBFF's own flat config key (not a connection string
// WithReference would populate), read directly by Duende.BFF's OIDC Authority -- needs the
// explicit WithEnvironment, live-verified as a real startup crash (GetRequiredValue("IdentityUrl")
// throws) without it. eventbus was missing entirely on the first pass -- live-verified as a real
// gap: WebBFF subscribes to 6 Kafka events (Program.cs) but fell back to its own
// appsettings.json's hardcoded "localhost:9092" instead of the real dynamic broker port.
var webBff = builder.AddDotnetProject("webbff", "../WebBFF/WebBFF.csproj")
    .WithReference(catalogApi)
    .WithReference(basketApi)
    .WithReference(orderingApi)
    .WithReference(identityApi)
    .WithReference(eventBus, connectionName: "eventbus")
    .WithEnvironment("IdentityUrl", identityApi.GetEndpoint("http"))
    // WebBFF reads BasketUrl via GetRequiredValue (see src/WebBFF/Program.cs)
    // and has no service-discovery fallback for this gRPC client; inject the
    // real AppHost-assigned Basket.API endpoint like IdentityUrl above.
    .WithEnvironment("BasketUrl", basketApi.GetEndpoint("Grpc"))
    .WaitFor(identityApi)
    .WaitFor(eventBus)
    .WaitFor(kafkaTopicSeeder);

var webhookClient = builder.AddDotnetProject("webhook-client", "../WebhookClient/WebhookClient.csproj")
    .WithReference(webhooksApi)
    .WithReference(identityApi)
    .WithEnvironment("IdentityUrl", identityApi.GetEndpoint("http"))
    .WaitFor(webhooksApi)
    .WaitFor(identityApi);

// CallBackUrl (SignedOutRedirectUri) needs WebhookClient's own address -- a self-reference,
// resolved lazily at runtime like any other EndpointReference, so it has to be set after the
// resource itself is declared rather than inline in the chain above.
webhookClient.WithEnvironment("CallBackUrl", webhookClient.GetEndpoint("http")); ;

// All three are managed with npm under Aspire (remove WithYarn()). The repo's .yarnrc.yml sets
// nodeLinker=node-modules so the yarn v1 lockfile is flat-file compatible, but yarn v1 refuses
// to run against any directory that declares packageManager:"yarn@4.x". Adding WithYarn() made
// every AddViteApp invocation launch the global yarn v1 binary, which exits immediately with
// "This project's package.json defines 'packageManager': yarn@4.18.0" — so they all hit
// Waiting -> FailedToStart. Using npm instead is correct here because the dependency graph is
// already a flat node_modules layout in each sub-project (confirmed by ls after clean install).
var identityWebApp = builder.AddViteApp("identity-webapp", "../Identity.WebApp")
    .WithReference(identityApi)
    .WaitFor(identityApi);

var webApp = builder.AddViteApp("webapp", "../WebApp")
    .WithHttpEndpoint(port: 5045, name: "http")
    .WithReference(webBff)
    .WaitFor(webBff);

var webhookClientWebApp = builder.AddViteApp("webhookclient-webapp", "../WebhookClient.WebApp")
    .WithReference(webhookClient)
    .WaitFor(webhookClient);

// Identity API's GetRequiredValue clients all need real downstream service URLs --
// without these Aspire never provisions them and Identity.API crashes at startup.
identityApi.WithEnvironment(context =>
{
    context.EnvironmentVariables["WebAppClient"] = "http://localhost:5045";
    context.EnvironmentVariables["WebBffClient"] = "http://localhost:5045";
    context.EnvironmentVariables["WebhooksWebClient"] = "http://localhost:5062";
    context.EnvironmentVariables["BasketApiClient"] = "http://localhost:5222";
    context.EnvironmentVariables["OrderingApiClient"] = "http://localhost:5224";
    context.EnvironmentVariables["WebhooksApiClient"] = "http://localhost:5227";
    context.EnvironmentVariables["ClientAppCallback"] = "eshop://authcallback";
});

builder.Build().Run();
