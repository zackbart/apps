# Eater Photon transport

The Worker owns meal analysis, prompt state, corrections, and idempotency. This small Node process only handles the two Spectrum operations a Worker cannot perform:

- read photo bytes from the live iMessage stream and upload them to the Worker;
- send native iMessage polls and display the Worker's result.

Signed text and poll-vote webhooks go directly to the Worker. The transport holds no meal or prompt state and can run on any persistent Node 22 host.

```bash
npm install
npm run typecheck
npm start
```

Copy `.env.example` to `.env` or provide the variables through your process manager. Never commit the credentials.

`./run-keychain.sh` is an optional Mac launcher. It reads credentials from Keychain and starts the transport without a plaintext secret file.

Run `./run-keychain.sh welcome` once to start the shared-line conversation.
