# Server packet pipeline

Authenticated WebSocket traffic passes through these stages:

1. Global, IP, and user connection admission.
2. Authentication concurrency gate.
3. Pooled fragmented-frame assembly with a strict byte limit.
4. Single envelope decode from UTF-8 bytes.
5. Per-session and global message rate limits.
6. Frozen message-type dispatch table.
7. Typed payload deserialization using source-generated JSON metadata.
8. Message-specific asynchronous work.
9. Bounded single-writer outbound queue with a send timeout.

`startRound` additionally acquires a Redis owner lease before ticket consumption. This serializes the same player across replicas; completion, expiry, and disconnect release only leases owned by the current session, while TTL handles crashed replicas.

Relevant components:

- `WebSocketAdmissionController`: connection and authentication admission.
- `WebSocketFrameReceiver`: pooled text-frame assembly.
- `ProtocolEnvelopeDecoder`: envelope validation and routing metadata.
- `ProtocolMessageDispatcher`: constant-time message-kind lookup.
- `WebSocketOutboundQueue`: ordered backpressure-aware sends.
- `TimingProtocolJsonSerializerContext`: source-generated serializer metadata.
- `TimingServerMetrics`: connection, message, RTT, and score instruments.
- `OperationalLogThrottler`: prevents outage and overload warning storms while metrics count every failure.

The packet loop remains sequential per connection to preserve protocol ordering. Redis and other I/O are asynchronous, so one slow session does not occupy a worker thread. Independent score/achievement writes and bootstrap reads execute concurrently.
