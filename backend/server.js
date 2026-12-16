import "dotenv/config";
if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  const { NodeSDK } = await import("@opentelemetry/sdk-node");
  const { getNodeAutoInstrumentations } =
    await import("@opentelemetry/auto-instrumentations-node");
  new NodeSDK({ instrumentations: [getNodeAutoInstrumentations()] }).start();
}
const { start } = await import("./src/app.js");
await start();
