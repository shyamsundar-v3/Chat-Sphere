const pem = (value) => value?.replace(/\\n/g, "\n");

export function kafkaConfig(env = process.env) {
  const brokers = env.KAFKA_BROKERS?.split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (!brokers?.length || brokers.some((x) => !/^[\w.-]+:\d+$/.test(x))) {
    throw Error("Expected Kafka broker host:port pairs");
  }
  const { KAFKA_USERNAME: username, KAFKA_PASSWORD: password } = env;
  const ca = pem(env.KAFKA_CA);
  const cert = pem(env.KAFKA_CERT);
  const key = pem(env.KAFKA_KEY);
  if (!!cert !== !!key || !!username !== !!password) {
    throw Error("Incomplete Kafka authentication settings");
  }
  const tls =
    env.NODE_ENV === "production" ||
    env.KAFKA_TLS === "true" ||
    !!(ca || cert || username);
  const mechanism = env.KAFKA_SASL_MECHANISM || "plain";
  if (!["plain", "scram-sha-256", "scram-sha-512"].includes(mechanism)) {
    throw Error("Unsupported Kafka SASL mechanism");
  }
  return {
    clientId: "chat-sphere-v2",
    brokers,
    ssl: tls && {
      rejectUnauthorized: true,
      ...(ca && { ca: [ca] }),
      ...(cert && { cert, key }),
    },
    ...(username && { sasl: { mechanism, username, password } }),
  };
}
