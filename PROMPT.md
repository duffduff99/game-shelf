Build a browser game for my self-hosted "Game Shelf" console. Follow this contract exactly.

THE GAME I WANT:
(describe the game here)

HOW IT IS PLAYED (pick one and delete the others):
- SOLO: one player on one screen.
- OWN SCREENS: everyone opens the same page on their own laptop, phone or TV and plays in one shared match.
- PARTY: the TV shows the game. Each player's phone is their controller.

WHERE IT RUNS
- The TV runs Chromium full screen, 1920x1080, with Xbox controllers and no mouse or keyboard.
- Phones are iPhone and Android on the home Wi-Fi. The site is served over HTTPS through a reverse proxy.
- The game is served from a sub-path such as /play/my-game/, not from the root of the site.

PACKAGE
- Only if I say the game is for grown-ups: add "adult": true to game.json. For a single .html file, just remind me to tick the grown-ups box when I upload it.
- SOLO: deliver ONE self-contained .html file. Everything is inline.
- OWN SCREENS and PARTY: deliver a .zip holding a Node server, with these at the top level:
  - game.json, for example:
    {"id":"my-game","title":"My Game","description":"One sentence.","type":"server","start":"server.js","players":"1-8","phones":"play","join":"","controls":["keyboard","mouse","touch","gamepad"]}
    "id": lowercase letters, numbers and dashes. Never change it between versions.
    "phones": "play" for OWN SCREENS, "pad" for PARTY, "no" if phones are not used.
    "join": the page phones open, relative to the game. Empty for OWN SCREENS, "join.html" for PARTY.
  - server.js, its public files, package.json, and node_modules with every dependency included. Pure JavaScript packages only.
  - cover.png, box art in 3:4 portrait, 600x800, readable from across a room.

RULES FOR EVERY GAME
1. Use relative URLs only. Never start a URL with "/".
2. Load nothing from the internet: no CDNs, web fonts or remote images.
3. Prefix every localStorage key with the game id, because all games share one site.
4. Work at any size from a phone in portrait to 1920x1080. On the TV, keep text at least 24px tall and keep important things away from the edges.
5. Show which buttons do what, using the names on an Xbox controller.
6. Do not use alert(), confirm(), prompt(), popups, or links that leave the game.

RULES FOR SERVERS
1. Listen on process.env.PORT. GET / must return the game's page.
2. Open the WebSocket relative to the page:
   const u = new URL('./', location.href); u.protocol = u.protocol.replace('http', 'ws'); const ws = new WebSocket(u);
3. Write files only inside process.env.DATA_DIR. The server runs under Node's permission model: it cannot read outside its own folder, start other programs, use worker threads or load native add-ons.
4. The server starts when somebody opens the game and is stopped a few minutes after the last WebSocket closes. Save what matters as it happens, and exit cleanly on SIGTERM.
5. Clients reconnect by themselves with a random token kept in sessionStorage, so a phone that locks can rejoin with its score.
6. The server decides the rules and the scores. Check every message and ignore bad ones.
7. One shared match. No room codes and no accounts. People can join and leave at any time.

CONTROLLERS (navigator.getGamepads, standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View, 9 Menu, 12-15 D-pad, axes 0/1 left stick, 2/3 right stick)
1. Poll every frame. Use a stick dead zone of 0.2.
2. EVERYTHING must be reachable with a controller: title screen, menus, settings and results. D-pad or left stick moves a clearly visible highlight, A selects, B goes back. If a name is needed, offer a ready-made random one.
3. Menu (9) pauses. Never use View + Menu together, or button 16: those belong to the console.
4. Never require a mouse, pointer lock or typing when a controller is in use.
5. If several people can share the TV, each connected controller is a separate player.

PARTY ONLY
- "/" is the TV view. It has no private information and needs no input beyond starting a round, which a phone or a controller can do.
- "join.html" is the phone view: a name box with a random suggestion, then large touch buttons, in portrait. Set touch-action: none on controls and block double-tap zoom, since iPhone Safari ignores user-scalable=no.
- Show on the TV who has joined. The console draws the QR code, so just say "Press View + Menu to add players by phone".

BEFORE YOU HAND IT OVER
Test it from a sub-path, with a controller only, and on a phone-sized screen. Then list what you tested and what you could not.
