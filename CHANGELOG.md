# Changelog

## [Unreleased]

### Changed

## [2.4.7] 20-12-2026

### Changed

- fix: improve client error handling⁠

## [2.4.6] 13-12-2026

### Changed

- fix: skip QoS0 encoding when backpressured
- fix: simplification of mqttConn and connNext

## [2.4.5] 09-12-2026

### Changed

- fix: fix edge cases and improve performance

## [2.4.4] 29-11-2026

### Changed

- fix: avoid timers keeping node alive after close

## [2.4.3] 28-11-2026

### Changed

- fix: allow password without username on V5 connect, per specification

## [2.4.2] 27-11-2026

### Changed

- fix: rename geReasonCode
- fix: disallow packetId 0
- fix: improve catching UTF-8 errors

## [2.4.1] 17-10-2026

### Changed

- chore(dev): remove node-forge as devDependency

## [2.4.0] 11-10-2026

### Changed

- feat: add maxBufferSize to websockets
- chore: refactor ConnNext adapters
- chore(dev): @types/node to 26.6.5

## [2.3.0] 10-10-2026

### Changed

- feat: replace Readable/Writable stream by ConnNext adapter to reduce overhead
  and complexity

## [2.2.0] 26-09-2026

### Changed

- feat: add default exports
- chore: improve documentation

## [2.1.0] 26-09-2026

### Changed

- feat: change to Dual Declaration, e.g. TAuthenticationResult =>
  AuthenticationResult, TBitMask => BitMask etc
- chore: improve documentation

## [2.0.3] 25-09-2026

### Changed

- fix: change getOrInsert polyfill so that it is accepted by JSR.io

## [2.0.2] 25-09-2026

### Changed

- fix: deno fmt CHANGELOG.md

## [2.0.1] 25-09-2026

### Changed

- fix: update deno.lock

## [2.0.0] 24-09-2026

### Changed

- feat: replace BYOD stream by Default Readable/Writable stream
- feat: support MQTT v5
- feat(server): close connection on unauthorized publish (was ignore)
- feat(server): add preconnect timeout
- feat(server): set default max incoming message size to 2Kb (was 2Mb)
- feat(server): limit max number of topic and topicFilter levels to 50
- feat(server): add TLS client and server
- feat(server): add WebSocket client and server
- feat(server): refactor server persistence and add sqlite based persistence
- feat(server): add a preconnect handler
- feat(server): add a processAuth handler to handle v5 auth messages
- feat(server): add Eclipse paho compatibility testing
- chore: add many more tests
- chore: remove .vscode files from repo
- chore: move benchmarks to tools folder
- chore: simplify mqttPacket encoder/decoder exports
- fix(server): fix empty payload to clear retained message
- fix(client): fix client handling of broker V5 rejects
- fix(trie): fix matching empty levels on wildcards
- fix: remove password from demo logging and debug logging

## [v1.11.3] 31-05-2026

### Changed

- chore(deps): update @types/node to 24.12.4
- chore(dev): update types and tsconfig to support TypeScript 6

## [v1.11.2] 14-10-2025

### Changed

- fix: make QoS 2 compliant to MQTT-4.3.3-2 of 3.11 (#58)
- chore(deps): bump github/codeql-action from 3 to 4 (#57)
- chore(dev): refactor benchmarks (#56)

## [v1.11.1] 12-10-2025

### Changed

- feat(util): add ArrayQueue
- docs(README): fix section link, fix typos and improve grammar (@Tobbe)
- perf: bringing Opifex to MQTT.js's orders of magnitude (@jacoscaz)

## [v1.11.0] 03-10-2025

### Changed

- feat(client): adds callback hooks for connection state changes, surfaces
  connection state (@jacoscaz)
- fix(client): await subscribe in mqtt.ts
- chore(doc): update jsdoc to improve docs on JSR.io

## [v1.10.1] 02-10-2025

### Changed

- fix(deno): update deno.lock

## [v1.10.0] 02-10-2025

### Changed

- fix(subscription): fixes breaking subscription when using wildcards due
  (@jacoscaz)
- feat: add MQTT v5 support to Opifex client (not server yet) to mismatched
  encoder method
- chore: update dependencies
  - @types/node ^22.13.1 → ^24.6.2
- fix: Typescript 5.9 compatibility issue

## [v1.9.4] 30-05-2025

### Changed

- fix: improved encoder buffer packing performance

## [v1.9.3] 23-04-2025

### Changed

- fix: added more JSdoc comments

## [v1.9.2] 22-04-2025

### Changed

- fix: fix Deno lint warnings on trie.ts

## [v1.9.1] 22-04-2025

### Changed

- fix: update deno.json

## [v1.9.0] 22-04-2025

### Changed

- feature: exported more types in /persistence
- fix: updated compatibility with Deno 2.2

## [v1.8.2] 09-02-2025

### Changed

- fix: added more JSdoc comments

## [v1.8.1] 09-02-2025

### Changed

- fix: fix export of mqttConn

## [v1.8.0] 08-02-2025

### Changed

- feature: added "exports" section to README.md and added /examples
- feature: export mqttCon and Persistence

## [v1.7.1] 08-02-2025

### Changed

- fix: fixed npm publication flow

## [v1.7.0] 08-02-2025

### Changed

- feature: added Typescript definitions (*.d.ts) and sourcemaps to /dist

## [v1.6.3] 31-01-2025

### Changed

- fix: improve memory persistence backend on reconnects

## [v1.6.2] 19-01-2025

### Changed

- fix: added more JSdoc comments

## [v1.6.1] 18-01-2025

### Changed

- fix: fixed Deno lint type errors

## [v1.6.0] 18-01-2025

### Changed

- added: export TcpClient and TcpServer for both NodeJS and Deno
- added: export mqttPacket and utils

## [v1.5.1] 16-01-2025

### Changed

- fixed issue with QoS=1

## [v1.5.0] 02-01-2025

### Changed

- added client certificate support to mqtts.ts

## [v1.4.0] 02-01-2025

### Changed

- added client certificate support (w0otness)

## [v1.3.0] 19-11-2024

### Changed

- update: added architectural description of Opifex to documentation
- update: added comments to platform specific code to explain boundary between
  platform agnostic and platform specific.
- update: set default clientId in client
- fix: improve handling of errors if client connect fails

## [v1.2.1] 01-11-2024

### Changed

- fix: unlock last BYOB request using respond(0)

## [v1.2.0] 01-11-2024

### Changed

- added support for NodeJS < 22.0.6 by adding transpiled Javascript in `/dist`

## [v1.1.0] 01-11-2024

### Changed

- added support for NodeJS >= 22.0.6 using --experimental-strip-types

## [v1.0.0] 09-10-2022

Initial version
