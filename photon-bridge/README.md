# Eater Photon bridge

Photon webhooks do not contain attachment bytes. This small process reads iMessage photos through the live Spectrum SDK, converts them to JPEG, and sends them to the Eater Worker.

It ignores text messages. Photon sends those directly to the Worker webhook.

```bash
npm install
npm run typecheck
npm start
```

Copy `.env.example` to `.env` or provide the variables through your process manager. Never commit the credentials.

On Zack's Mac, `./run-keychain.sh` reads the credentials from Keychain and starts the bridge without a plaintext secret file.

Run `./run-keychain.sh welcome` once to start the shared-line conversation.
