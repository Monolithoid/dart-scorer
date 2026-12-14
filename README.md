# dart-scorer

A web app that scores steel-tip darts from a single webcam.

The site is only for allowed Google accounts: administrators add them in the
**Admin** tab.

The page has three tabs: **Camera** (camera and calibration), **Players** (game,
players and teams) and **Game** (the game in progress). Players are added once
and kept in the browser; each game picks among them.

Status: camera and calibration work, and Around the clock, Tug of war, 501 and
Killer can be played by touching each dart on the board: a drawn
one, or the view of a calibrated camera. Automatic dart
detection is experimental and still to be tuned on real images.

A calibration is adjusted on the rectified view of the **Camera** tab: drag each
of the 4 yellow points to where the board shows it.

If the camera slips a little, **Realign** looks for the board around its last
place and fits the calibration to the edges of the sectors and rings; asking the
LLM does the same first. A calibration is replaced only if the new one fits
clearly better, so a very small move may be left alone. The numbers around the
board, remembered at calibration, guard against a board turned onto the wrong
sectors: calibrate with them in view and the darts out. **Undo realign** brings
back the calibration replaced last. A large move needs new clicks, as does a
calibration made before this feature. Tried on a few images and on simulated moves only.

With **Live check** on, the **Camera** tab does this continuously: the outline of
the board is drawn on the camera image, and turns green with an **OK** once it has
fitted for a few checks in a row. Move the camera slowly and the outline follows,
as far as small successive realignments can. If the board is lost, tap its bull on
the camera image, or go back to where you calibrated, with the board on the
outline. A tap helps only if the board still looks about the same size and angle. **Undo realign** also turns the
live check off.

The live check goes on during a game, less often, and **Realign camera** in the
**Game** tab does it at once. After a realignment, auto detection resumes by
itself if the board was empty; otherwise take the darts out and press **Board is
empty**. Turning a phone from portrait to landscape needs a new calibration.

Auto detection takes the end of a dart towards the point under the camera for its
tip; the calibration says where that is. Seen nearly front-on, it takes the
thinner end instead: put the camera a little to the side.

**Capture** downloads one JSON file with the full camera image, the rectified
view and the calibration. These files may show the room: keep them out of the
repository.

## Recorded volleys

The volleys of **administrators** are kept on the server, as future training and
test data; nothing is kept for the other accounts. **Record volleys** in the
**Game** tab, on by default for them, turns it off. A volley is recorded when it
is validated with a calibrated camera: the darts and who put each one there (hand,
auto detection or LLM), what was proposed, the LLM answer, and, when the last dart
was entered and at validation, the full camera image, the rectified view and the
calibration with its correction; also the images taken when
the LLM was asked. These images may show the room. A dart of origin `llm-zone`
is in the middle of the zone the LLM read, not at its tip. A volley marked
`closed` (bust, win) may show more darts than it lists. Nothing checks that the
darts were still on the board in an image.

A volley is marked `validated`, or `corrected` if a proposed dart was changed, or
if the volley was changed after **Previous volley**. `validated` means the player
accepted the volley, not that each position was checked. Corrections add a revision:
nothing is rewritten or deleted. Each volley is a directory of `volleys/` in the
data directory, a few images of some hundreds of kilobytes each; nothing prunes
it. A volley is not recorded without camera, if a dart was entered while the camera
or the recording was off, or if the page was reloaded while its darts were being
entered; and a record that fails to send is lost.

## Guided throws with auto detection (experimental)

While **Auto detection** is checked, the thrower is guided: a green frame and a
beep when a dart may be thrown, orange otherwise. Press **Board is empty** first,
then wait for the green before each dart; darts stay in the board until the volley
is validated. If the number does not move on, press **Miss** (`M`) or touch the
board where the dart is. A recorded volley then keeps, for each dart, how it was
signalled and what the camera showed, and whether the list is thought to be in the
order of the throws. That is a guess: two darts thrown without waiting are
reported as one, and a miss entered after a later dart goes unnoticed.

With **LLM reading** also checked, a volley whose three darts were all detected,
none entered or changed by hand, is sent to the model by itself, as the three
successive rectified views. If it reads three darts, they replace the detected
ones, in order (a detected tip already in the zone read is kept); a volley
changed or validated before the answer is left alone.
Not tried with a real camera or model yet.

## Vision model (experimental)

With an OpenAI API key in `VISION_API_KEY`, the **Game** tab offers an **LLM
reading**, off until checked (see above for auto detection): **Ask the LLM** sends the rectified view of the
board to an OpenAI model and shows what it reads. If the volley is still empty,
the darts read are entered in it, to be checked and corrected on the board; darts
already entered are never replaced, and nothing is entered while auto detection
is on. Take the darts out between volleys, or they are read again. Only the rectified view goes to the model; it may still show a little of
what surrounds the board.

Every allowed account can use it, without a quota, on the owner of the key's
bill. The server stores the answer and the images only with a recorded volley
(see above). In the **Admin** tab, administrators pick the model (default
`gpt-6.2-astra`) and its reasoning effort: a lower effort should answer sooner,
maybe less accurately; the efforts accepted depend on the model. They can also ask
where each dart is: its tip and its back are then drawn on the board. A dart is
entered at the tip read if that tip gives the score read, otherwise in the middle
of the zone, which is not where the dart really is.

## Development

Server (Python 3.12+):

```bash
cd server
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/pytest
.venv/bin/uvicorn app.main:app --reload --env-file ../.env
```

Copy `.env.example` to `.env` first and fill in the
[Google sign-in](#google-sign-in) variables: the app needs them in development
too.

Web (Node 24), in another terminal:

```bash
cd web
npm install
npm run dev
```

Vite forwards `/api` to the server on port 8000.

## Google sign-in

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients),
   configure the consent screen, then create an OAuth client of type
   **Web application**.
2. Add the **Authorized JavaScript origins**: the HTTPS address of the site, and
   for development `http://localhost` and `http://localhost:5173`. No redirect
   URI and no client secret are needed.
3. Set `GOOGLE_CLIENT_ID` to the client ID, and `ADMIN_EMAILS` to the accounts
   that manage the others.

Administrators are always allowed. The accounts they add are kept in
`accounts.json` in the data directory, next to `vision.json` (the settings of the
vision model), `volleys/` and `session.key`, which signs the
session cookies (delete it to sign everybody out). Only Gmail and Google
Workspace accounts are accepted.

## Deployment with Coolify

1. A push to `main` builds two images and publishes them to
   `ghcr.io/monolithoid/dart-scorer` (the site) and
   `ghcr.io/monolithoid/dart-scorer-training` (the training, with PyTorch).
2. Once, after the first build: make both GitHub packages public.
3. In Coolify, create a resource from this repository with the **Docker Compose**
   build pack (`/docker-compose.yaml`).
4. Create the data directory on the server, writable by the container user:

   ```bash
   sudo mkdir -p /var/lib/dart-scorer
   sudo chown 10001 /var/lib/dart-scorer
   ```

5. Set the domain on the `dart-scorer` service (HTTPS is required for the webcam
   and the sign-in) and the [Google sign-in](#google-sign-in) variables, then
   deploy.

| Variable | Default | Purpose |
|---|---|---|
| `DATA_PATH` | `/var/lib/dart-scorer` | Data directory on the server (use it in step 4) |
| `IMAGE_TAG` | `latest` | Image version to deploy |
| `GOOGLE_CLIENT_ID` | none | OAuth client ID |
| `ADMIN_EMAILS` | none | Administrators, comma-separated |
| `VISION_API_KEY` | none | OpenAI API key; empty turns the vision model off |
| `TRAINING_CPUS` | `2` | Processors the training container may use |
| `TRAINING_MEMORY` | `6g` | Memory the training container may use |

### Training the model

Administrators have a **Training** page. A small network, pretrained on everyday
photos, learns where the tips are from the validated volleys, and a reinforcement
starts by itself after a number of new volleys that the page sets. The first run,
and any start again from zero, are started from the page.

The training runs in its own container, so the site image stays small. It takes no
request: it looks in the shared data directory for a waiting run, trains in a
process of its own, and sleeps again, using about 45 MB when idle. A run that
needs more than `TRAINING_MEMORY` fails, and the rest of the server is not
touched. The pretrained weights are downloaded once into the data directory.
