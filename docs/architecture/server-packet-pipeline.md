# Server packet pipeline

Authenticated WebSocket traffic passes through these stages:

1. Global, IP, and user connection admission.
2. Authentication concurrency gate.
3. Dedicated receive loop: pooled fragmented-frame assembly with a strict byte limit and a timestamp captured at the final frame.
4. Per-session and global message rate limits at receipt, before queueing.
5. Bounded inbound queue (`WebSocket:InboundQueueCapacity`, default 32).
6. Single envelope decode from UTF-8 bytes and frozen message-type dispatch table.
7. Typed payload deserialization using source-generated JSON metadata.
8. Sequential message-specific asynchronous work, using the original receipt timestamp for stop/probe packets.
9. Bounded single-writer outbound queue with a send timeout.

`startRound` additionally acquires a Redis owner lease before ticket consumption. This serializes the same player across replicas; completion, expiry, and disconnect release only leases owned by the current session, while TTL handles crashed replicas.

Relevant components:

- `WebSocketAdmissionController`: connection and authentication admission.
- `WebSocketFrameReceiver`: pooled text-frame assembly.
- `WebSocketInboundQueue`: receives during earlier handlers/sends, preserves packet order, and owns pooled buffers until consumption or disposal.
- `ProtocolEnvelopeDecoder`: envelope validation and routing metadata.
- `ProtocolMessageDispatcher`: constant-time message-kind lookup.
- `WebSocketOutboundQueue`: ordered backpressure-aware sends.
- `TimingProtocolJsonSerializerContext`: source-generated serializer metadata.
- `TimingServerMetrics`: connection, message, RTT, and score instruments.
- `OperationalLogThrottler`: prevents outage and overload warning storms while metrics count every failure.

The handler loop remains sequential per connection to preserve state transitions and response ordering. The receive loop continues while a handler awaits Redis or a socket send. A slow earlier request can delay a result response, but does not add its handler delay to a stop packet already received by the application. Network/OS scheduling and runtime pauses before receipt remain outside this guarantee.

The inbound queue never waits for space: that would delay the next receipt timestamp. On overflow it stops receiving, drains already accepted messages in order, then closes with 1013. Rate-limit and protocol closes also preserve accepted message order. Close output is sent by the session handler, never concurrently by the receiver. Disposal cancels the pending receive and returns unconsumed pooled buffers.

Redis and other I/O are asynchronous, so one slow session does not occupy a worker thread. Independent score/achievement writes and bootstrap reads execute concurrently. Score submission returns both previous and updated rank from one atomic Lua operation. Title reads use one MGET per nonempty page on the current standalone Redis deployment.

`timing.websocket.inbound_queue_wait` measures receipt-to-dispatch delay and `timing.websocket.request_duration` measures handler-through-send duration; both use a bounded protocol-type tag. The load client separately measures stop-to-result latency, including the network. See [local performance preparation](../guides/development/server-performance.md) for compatibility and verification details.
