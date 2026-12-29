# Launch guide

For the agent (or person) putting ClaudeOdds live. Read all of it before you start. Work in order, and do not go past a step whose check fails.

| Part | Where | Needs |
| --- | --- | --- |
| Website and admin (`server/`) | Hostinger, Node.js site | the database |
| Database (MongoDB) | the owner's VPS | nothing |
| Engine (`engine/`), which collects the free data | the same VPS | the website |

So the order is: database, website, engine, owner's settings, final checks.

## Rules

1. **The VPS runs live trading.** Do not stop, restart, update or reconfigure MetaTrader, any trading bot, or anything else already there. Do not reboot. Do not install Windows updates. If something needs a reboot, stop and ask.
2. **Other websites are live on the same Hostinger account.** Do not change their files, settings, environment variables, DNS or databases.
3. **Never use a database that already exists.** ClaudeOdds gets its own.
4. **Secrets** (passwords, keys, `ca.key`) never go into the repo, a commit, a log or the chat. Make them at random, at least 32 letters and numbers. Save them in one file only the owner can read, and tell the owner where it is.
5. **Ask before** spending money, buying a domain, switching on SSH, deleting anything, or replacing files on a site that is not empty.
6. Never invent bank details, wallet addresses or prices. The owner types those.
7. Say what you saw, not what you expect. If a check fails, say so.

## 0. Look first, change nothing

Write down and show the owner:

- VPS: system and version, CPU cores, free memory, free disk, how busy it is, and every running MetaTrader process with its start time. You compare these at the end.
- Whether MongoDB or Python is already there. If MongoDB is, leave it alone and run a second one on its own port with its own folder and service name.
- Hostinger: the plan, how many Node.js sites it allows and how many are used.
- The domain: whether the owner has it and where its DNS is.

**Needed on the VPS:** 3 GB of free memory and 10 GB of free disk. With less, stop and tell the owner. Do not make trading compete for memory.

## 1. Database on the VPS

1. **Install** MongoDB Community, the newest patch of a version whose own documentation lists this exact system (7.0 or newer; tested on 9.0), plus MongoDB Shell and MongoDB Database Tools. Official downloads only. Run it as its own service that starts by itself.
2. **Certificates.** Change `VPS_IP`:

       openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=ClaudeOdds DB CA" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" -keyout ca.key -out ca.pem
       openssl req -newkey rsa:3072 -nodes -subj "/CN=claudeodds-db" -keyout db.key -out db.csr
       # san.ext holds two lines:
       #   subjectAltName=IP:VPS_IP,IP:127.0.0.1
       #   extendedKeyUsage=serverAuth,clientAuth
       openssl x509 -req -in db.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 1825 -extfile san.ext -out db.crt

   `server.pem` is `db.key` followed by `db.crt`. Only the MongoDB service and administrators may read it. Move `ca.key` off the VPS to the owner's own computer. Note the end date (5 years).
3. **Settings.** Pick a random free port between 20000 and 40000.

       storage:
         dbPath: <its own folder>
         wiredTiger: { engineConfig: { cacheSizeGB: 0.5 } }
       net:
         port: <PORT>
         bindIp: 0.0.0.0
         tls:
           mode: requireTLS
           certificateKeyFile: <server.pem>
           CAFile: <ca.pem>
           allowConnectionsWithoutCertificates: true
       security:
         authorization: enabled

   Until the users below exist, keep `bindIp: 127.0.0.1`.
4. **Users.** One `root` user for the owner. One for the site: `claudeodds_app`, made in the `claudeodds` database, with only `readWrite` on `claudeodds`.
5. **Firewall.** First find the address Hostinger calls out from. Over SSH on the Hostinger account run `curl -4 https://api.ipify.org` a few times over ten minutes. No SSH: log blocked connections on the VPS, start the website, and read which address knocks (check that it belongs to Hostinger). Then open `<PORT>` for that address only, in the system firewall and in the VPS provider's firewall if it has one. Never open it to everyone. If the address keeps changing, stop and tell the owner. A free MongoDB Atlas database is the simple way out.
6. **Backups.** Every night `mongodump` the `claudeodds` database to a folder only administrators can read, keep 14 days. The password goes in a protected config file, not in the command.

**Check, and show the result of each:**
- From another computer, the port does not answer.
- On the VPS, connecting without a password, without TLS, or with `claudeodds_app` to another database is refused.
- One backup was made and restored into a scratch database, which you then removed.
- MongoDB starts by itself (service set to automatic), without rebooting to prove it.

## 2. Website on Hostinger

1. Make a new Node.js website on the domain. Add the variables **before** the first build, or it stops at start:

   | Name | Value |
   | --- | --- |
   | `MONGO_URL` | `mongodb://claudeodds_app:PASSWORD@VPS_IP:PORT/claudeodds?tls=true` |
   | `MONGO_CA` | `ca.pem` in base64, on one line (`base64 -w0 ca.pem`, on a Mac `base64 -i ca.pem`) |
   | `DB_NAME` | `claudeodds` |
   | `JWT_SECRET` | random, 64 characters |
   | `VAULT_KEY` | another random, 64 characters. Never change it later: it unlocks keys saved in the admin |
   | `ADMIN_EMAIL` | the owner's email |
   | `ADMIN_PASSWORD` | random, 20 or more characters. Used once, to make the first admin |
   | `PUBLIC_SITE_URL` | `https://the-domain`, no slash at the end |

2. Connect GitHub `Lamarrsdrip/caudeodds`, branch `main`, deploy on every push:

   | Setting | Value |
   | --- | --- |
   | Root directory | `server` |
   | Framework | Fastify |
   | Node.js | 22 |
   | Package manager | npm |
   | Build script | `build` |
   | Entry file | `dist/index.js` |
   | Output directory | leave empty |

3. SSL on, HTTP goes to HTTPS, and `www` goes to the plain domain.

**Check:** the build log ends well. `/api/health`, `/`, `/test`, `/join`, `/admin`, `/sitemap.xml` and `/llms.txt` answer 200 on HTTPS. The owner's email can sign in at `/admin`. The home page opens in under 2 seconds; if not, measure the time between Hostinger and the VPS and tell the owner.

**If it does not start:** `MONGO_CA is not a certificate` means the base64 is broken. `Server selection timed out` means the firewall or the port. `ERR_REQUIRE_ASYNC_MODULE` in `stderr.log` means top-level `await` came back into `server/src/index.ts`: Hostinger's loader `require()`s the entry file, so keep startup inside `main()`. `Authentication failed` means the password, or a sign in it that needs URL encoding (use letters and numbers only).

## 3. Engine on the VPS

This is the free data part. It reads football-data.co.uk and SportScore (`python -m claudeodds feeds` checks that this computer can reach both), learns, makes the picks, and sends them to the website. No API key and nothing to pay.

1. In the admin open **Engine** and make a key. It is shown once.
2. Copy the `engine` folder to its own place, for example `C:\ClaudeOdds\engine` or `/opt/claudeodds/engine`.
3. Python 3.11 or newer, installed for all users, next to any Python already there. Do not change what other programs use.
4. Put the address and the key in a file called `.env` in that folder, readable by administrators and the engine only:

       CLAUDEODDS_SITE=https://the-domain
       CLAUDEODDS_WORKER_TOKEN=the-key

5. Run `install-worker.ps1` as Administrator (Windows) or `sudo bash install-worker.sh` (Linux). It sets the engine to start by itself, at low priority, on half of the CPU cores at most.

The first start learns from years of games. Allow 20 to 40 minutes.

**Check:** Admin > Engine says it is online, shows a finished learning run and a recent sync. Admin > Picks shows today's picks, or the engine log says there are no games good enough today. The site's Predictions page shows real games. `data/engine.log` has no repeating error.

## 4. The owner fills these in

Admin > Settings: prices, bank account, wallet addresses, support contact, email address and its app password. Optional: AI key, X, Telegram. The site works without the optional ones. Do not type these for the owner, and do not ask for them in chat.

## 5. Final checks

1. On a phone, make a test account. Open picks, a match, the chat and the plan page. Start an order, press **Pay another way**, then delete the test account from its own page.
2. The other websites on the Hostinger account still open.
3. Every MetaTrader process from step 0 is still running with the same start time. Memory and CPU are back to about where they were.
4. No secret is in the repo: `git status` is clean.

Then tell the owner, in simple words: the address, what passed, what failed, where the secrets file and the backups are, and what is left for them to do.

## Later

- **Update the website:** push to `main`. After changing `web/`, run `npm run web` and commit `server/public` first.
- **Update the engine:** stop the "ClaudeOdds Engine" task, copy the new `engine` folder over the old one, keep `.env`, `data` and `venv`, start the task again. Run the installer only when `requirements.txt` changed. The saved models need the package versions they were trained with, so if there is a `requirements.lock`, install that instead.
- **Go back:** redeploy the previous commit in Hostinger. Data is not touched.
- **Site suddenly shows errors:** first check that Hostinger still calls from the address the firewall allows, then that MongoDB is running.
- **Google and Bing:** add the site to Search Console and Bing Webmaster Tools, paste both codes in Admin > Search and AI, submit `/sitemap.xml`.
