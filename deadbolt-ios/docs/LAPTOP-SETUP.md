# Join the iPhone to your desktop vault

The desktop already holds your vaults. The iPhone joins them; there is no server to configure.

1. On the Mac, make sure Deadbolt is running and unlocked (`deadbolt status`). The iOS app is built against upstream `86f1e5b`, the `0.0.0-dev-278` desktop build; check `deadbolt --version` if pairing fails.
2. On the iPhone, choose **Join from another device**, enter a device name and a passphrase for this iPhone (it can differ from the Mac's), and tap **Get pairing code**.
3. On the Mac, approve the code:

   ```sh
   deadbolt approve <five-word-code> --vault personal
   ```

   `--vault` names the vault the iPhone joins. A Mac holding a single vault accepts the command without it; one holding several refuses until you name one, even for its default.

   Codes work once and expire after five minutes. Keep the iPhone screen open until it finishes.
4. To add more vaults later, unlock the iPhone, open **Manage Vaults → Join a Vault from Another Device**, and approve the new code on the Mac with that vault's `--vault`.
5. Check the round trip with a throwaway login: add it on the Mac, pull to sync on the iPhone, edit it on the iPhone, and confirm the change on the Mac.

To add a desktop to a vault the iPhone holds, run `deadbolt join` on the desktop and enter its code in **Manage Vaults → (vault) → Add a Device**.

Devices connect through iroh, directly when they can and through encrypted relays otherwise. Relays never see vault contents. iOS doesn't keep the app running in the background, so the iPhone syncs while it is open and unlocked.
