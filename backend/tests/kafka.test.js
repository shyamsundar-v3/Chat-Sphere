import { expect, test } from "vitest";
import { kafkaConfig } from "../src/infrastructure/kafka.js";

const local = { KAFKA_BROKERS: "kafka:9092" };
test("production requires verified TLS, even if the local flag is false", () => {
  expect(kafkaConfig(local).ssl).toBe(false);
  expect(
    kafkaConfig({ ...local, NODE_ENV: "production", KAFKA_TLS: "false" }).ssl
      .rejectUnauthorized,
  ).toBe(true);
});
test("managed Kafka supports client certificates and SASL over TLS", () => {
  const config = kafkaConfig({
    ...local,
    KAFKA_CA: "first\\nsecond",
    KAFKA_CERT: "cert",
    KAFKA_KEY: "key",
  });
  expect(config.ssl).toEqual({
    rejectUnauthorized: true,
    ca: ["first\nsecond"],
    cert: "cert",
    key: "key",
  });
  const sasl = kafkaConfig({
    ...local,
    KAFKA_USERNAME: "user",
    KAFKA_PASSWORD: "test",
  });
  expect(sasl.sasl.mechanism).toBe("plain");
  expect(sasl.ssl.rejectUnauthorized).toBe(true);
  expect(() => kafkaConfig({ ...local, KAFKA_CERT: "cert" })).toThrow();
  expect(() => kafkaConfig({ ...local, KAFKA_USERNAME: "user" })).toThrow();
});
