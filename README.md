# Game Shelf

A game console for your home-made browser games. One Docker container, two addresses: the **console** (port 8080) for everyone, and the **admin** page (port 8081) for you.

## Start it on your Docker server

    cp .env.example .env      # then edit .env: set the password and your address
    docker compose up -d --build

Games, versions and saves live in the `shelf-data` volume, so rebuilding is safe.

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

If only the proxy should reach the ports, bind them to one address in `compose.yaml`, such as `"192.168.1.5:8081:8081"`. Keep both names off the internet: the console has no login.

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

## Phones

A QR code opens the game on the phone. What happens next depends on the game:

- **Own screen** (`"phones": "play"`): each phone is a full player in the same match. The TV is one more player.
- **Phone as controller** (`"phones": "pad"`): the TV shows the game, phones show buttons. The QR code opens the game's `join` page.

Set `PUBLIC_URL` to the address phones should use, or the code uses whatever address the TV has open.

## Adding games

Drop a `.html` or a `.zip` on the admin page. Multiplayer uploads are test-started first and refused, with the log, if they do not run. The five latest versions are kept, so you can roll back.

**Copy Claude prompt** gives you `PROMPT.md`: paste it into Claude, describe your game at the top, and upload what you get. To change a game later, press Download, give that file to Claude, then use Update.

Games without controller support still work in many cases: the console lets the controller move through their on-screen buttons, and sends key presses during play. Set the keys under Edit. Games aimed with a mouse need real controller support.

## Safety

Every multiplayer game runs under Node's permission model: it can read its own folder and write its own save folder, nothing else. It can still use the network. All games share one web address, so they can see each other's browser storage. That suits games you made yourself. Do not upload code from strangers.

## Tests

    npm install && node test/shelf.js path/to/cat-game.zip
