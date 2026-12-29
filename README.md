# Game Shelf

A game console for your home-made browser games. One Docker container, two addresses: the **console** (port 8080) for everyone, and the **admin** page (port 8081) for you.

## Start it

Everything is set with environment variables. The image is built from this repository, so there is nothing to pull from a registry.

| Variable | Default | What it does |
|---|---|---|
| `ADMIN_ENABLED` | `false` | Set to `true` to turn on the admin page |
| `ADMIN_PASSWORD` | none | Password for the admin page, which stays off without one |
| `ADULT_PIN` | none | 4 to 12 digits. Unlocks games marked for grown-ups. Mark it as a secret |
| `ADULT_MINUTES` | `30` | Locks those games again after this long without playing one |
| `PUBLIC_URL` | the address the TV has open | The console's HTTPS address, used for phone QR codes |
| `CONSOLE_PORT` | `8080` | Port for the console. `192.168.1.5:8080` uses that address only |
| `ADMIN_PORT` | `8081` | Port for the admin page, same format |
| `IDLE_MINUTES` | `5` | Stops an empty multiplayer game after this long |
| `MEMORY_LIMIT` | `2g` | Most memory the console and all running games may use together |

### Dockhand

1. Create a stack from Git with this repository's address and branch `main`.
2. Name it `game-shelf` and leave the compose path as `compose.yaml`.
3. Under the deploy options, turn on **Build images on deploy**. **Re-pull images** is not needed.
4. Add the variables above. Mark `ADMIN_PASSWORD` as a secret.
5. Deploy.

**To add or change games:** set `ADMIN_ENABLED` to `true` and redeploy. When you are done, set it back to `false` and redeploy. Your games keep working. While it is off, nothing answers on the admin port, so a reverse proxy shows its own error page there.

Docker names the storage volume after the stack, so a stack with a different name starts with an empty shelf.

### Command line

    cp .env.example .env      # then edit .env
    docker compose up -d --build

Games, versions and saves live in the `shelf-data` volume, so rebuilding is safe. Removing the stack **with its volumes** deletes them.

## Reverse proxy

Make two HTTPS names, for example `games.example.lan` to port 8080 and `games-admin.example.lan` to port 8081. The proxy must:

- **allow WebSockets** on the console name (multiplayer needs them)
- **pass the Host header and X-Forwarded-Proto**
- **allow 200 MB uploads** on the admin name

Nginx, inside each `server` block:

    client_max_body_size 200m;
    location / {
      proxy_pass http://DOCKER-SERVER:8080;      # 8081 for the admin name
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto $scheme;
      proxy_set_header Upgrade $http_upgrade;
      proxy_set_header Connection "upgrade";
      proxy_read_timeout 1h;
      proxy_request_buffering off;
    }

Nginx Proxy Manager: turn on "Websockets Support" and put `client_max_body_size 200m;` in the Advanced tab. Caddy and Traefik handle WebSockets by themselves.

If only the proxy should reach the ports, set `CONSOLE_PORT` and `ADMIN_PORT` to one address, such as `192.168.1.5:8081`. Keep both names off the internet: the console has no login.

## The TV

Run Chromium in kiosk mode on the machine plugged into the TV:

    chromium --kiosk --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-session-crashed-bubble https://games.example.lan

Browsers only notice a controller after you press a button on it. Xbox One pads work on Linux over USB. For Bluetooth, update the pad's firmware; if it still misbehaves, install the `xpadneo` driver.

| Xbox button | On the shelf | In a game |
|---|---|---|
| Stick or D-pad | Move | The game decides |
| A | Play | The game decides |
| Y | Join by phone (QR code) | The game decides |
| Hold View + Menu | | Shelf menu: phone QR code, restart, quit |

## Install it as an app

The console is a PWA. Installing needs the HTTPS address, with a certificate the device trusts.

- **Android:** Chrome menu, "Add to Home screen", "Install"
- **iPhone, iPad:** Safari share button, "Add to Home Screen"
- **Computer:** the install icon in the address bar of Chrome or Edge

It opens full screen without browser bars. In a game, the tab on the left edge leads back to the shelf. The games run on your server, so the app needs the home network. Without it you get a page that keeps trying to reconnect. For the TV, kiosk mode is still the better choice because nobody can leave it by accident.

## Games for grown-ups

Tick **Grown-ups only** when you add a game, or later under Edit. Set `ADULT_PIN`, and then:

- A locked TV, phone or computer does not show these games, and the server refuses their direct links.
- **X** on a controller, **G** on a keyboard or the Grown-ups button on a phone asks for the PIN. It unlocks that one device only.
- The device locks again after `ADULT_MINUTES` without playing one of these games, or straight away with the same button.
- The QR code on an unlocked TV lets a phone into that one game for 12 hours, without the PIN. The code itself expires after 10 minutes. Anyone who can see the screen can scan it.
- Without `ADULT_PIN`, nobody can open them. Five wrong PINs block new tries for 5 minutes.

Restarting the container locks everything. This keeps children out on normal devices. It is not meant to stop someone with the PIN, the admin password or access to your Docker server.

## Phones

A QR code opens the game on the phone. What happens next depends on the game:

- **Own screen** (`"phones": "play"`): each phone is a full player in the same match. The TV is one more player.
- **Phone as controller** (`"phones": "pad"`): the TV shows the game, phones show buttons. The QR code opens the game's `join` page.

Set `PUBLIC_URL` to the address phones should use, or the code uses whatever address the TV has open.

## How multiplayer games run

A multiplayer zip holds a small Node.js server program plus the web pages it serves. It does not need its own container, because this container already has Node.js:

1. Uploading unpacks the zip into the `shelf-data` volume.
2. When someone opens the game, the console starts its server as a separate process on a private port inside the container.
3. The console passes everything under `/play/<game>/`, WebSockets included, to that process. No extra ports or proxy rules are needed.
4. Everyone who opens the game reaches the same process, so they share one match.
5. When everybody has left, it is stopped after `IDLE_MINUTES`. Files the game saved stay in the volume.

## Adding games

Turn on the admin page with `ADMIN_ENABLED`, then drop a `.html` or a `.zip` on it. Multiplayer uploads are test-started first and refused, with the log, if they do not run. The five latest versions are kept, so you can roll back.

**Copy Claude prompt** gives you `PROMPT.md`: paste it into Claude, describe your game at the top, and upload what you get. To change a game later, press Download, give that file to Claude, then use Update.

Games without controller support still work in many cases: the console lets the controller move through their on-screen buttons, and sends key presses during play. Set the keys under Edit. Games aimed with a mouse need real controller support.

## Safety

Whoever can log in to the admin page can run code on this server. Keep it off when you are not using it, choose a long password that you use nowhere else, and allow port 8081 only from your own computer. Block connections from this container to the rest of your network if you can.

Every multiplayer game runs under Node's permission model: it can read its own folder and write its own save folder, nothing else. It can still use the network. All games share one web address, so they can see each other's browser storage. That suits games you made yourself. Do not upload code from strangers.

## Tests

    npm install && node test/shelf.js path/to/cat-game.zip
