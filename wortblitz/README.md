# ⚡ WortBlitz

A very simple online vocabulary game. Pick a language (German, Spanish or French), tap the right
translation, earn points (correct answers in a row give bonus points), climb the shared **leaderboard**,
and **chat** with other players: a public "Everyone" room plus private messages
(tap a player in the Ranking tab).

It works in any phone or computer browser, and on phones it can be added to the home screen so it
opens like a normal app.

It has no dependencies: just Node.js 18 or newer.

## Run it on your computer
```
cd wortblitz
npm start
```
Open http://localhost:3100. Phones on the **same Wi-Fi** can open `http://<your computer's IP>:3100`.
This is only for testing: it stops when your computer sleeps or you close the terminal.

## Put it online so friends can play anywhere (hosting)
The leaderboard and chat live on a server, so to share the game with friends, the server has to
run somewhere on the internet. Free option with **Render**:

1. Put the `wortblitz` folder in its own GitHub repository (`render.yaml` is already included).
2. On https://render.com choose **New → Blueprint**, and pick that repository.
3. After a few minutes you get a link like `https://wortblitz.onrender.com`. Send it to your friends.

Notes on the free plan:
- The server sleeps after about 15 minutes with no visitors; the next visitor waits about 30–60 seconds while it wakes up.
- Its disk is not permanent: scores and messages are reset when the service restarts or you redeploy.
  To keep them, add a Render **persistent disk** (paid) mounted at a folder, and set the environment
  variable `DATA_DIR` to that folder. Any other Node host (Railway, Fly.io, a small VPS) works too.

## Install on a phone
Open the link, then:
- **Android (Chrome):** menu ⋮ → **Add to Home screen** / **Install app**.
- **iPhone (Safari):** Share button → **Add to Home Screen**.

## Accounts
There are no passwords, to keep it simple. Choosing a name creates a player, and that phone/browser
remembers it. If someone clears their browser data, they lose access to that name.

## Add words or languages
Edit `words.js`. Each language is a list of `[word, English meaning]` pairs.
