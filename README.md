<p align="center"><img src="src/icon.png" width="96" alt="Bolo! Hindi icon"></p>

# Bolo! Hindi

**Learn basic Hindi in a year — one short unit a week.**
Hindi is written in English letters (no Hindi script to learn), and every word is spoken aloud, then used in a real sentence, so it sticks.

## ⬇️ Download

Go to **[Releases](../../releases/latest)** and download:

| Your computer | File | How to start |
|---|---|---|
| **Windows** | `Bolo-Hindi-Windows.zip` | Unzip it, open the **Bolo Hindi** folder, double-click **Start Bolo Hindi**. Nothing to install. |
| **Linux** | `Bolo-Hindi-x86_64.AppImage` | Right-click → Properties → allow running as a program, then double-click. |

> On Windows you may see *"Windows protected your PC"* the first time — click **More info → Run anyway**.

## ✨ What's inside

- **52 units (one a week)** across 4 levels: greetings, numbers, family, food, directions, shopping, travel, all the main tenses, chatting online, slang, festivals and idioms — about 1,100 words and phrases
- **Hear it, then use it:** every new word is said three times slowly, then used in a sentence, in the same Hindi voice
- **"How to use it" examples** for every word, like *"**maaf kijiye**, I didn't mean to bump into you"*
- **Spaced repetition reviews** — words come back right before you'd forget them
- **12 games:** Flashcards, Quick Quiz, Listening, Match Pairs, Memory Flip, Sentence Builder, Fill the Gap, Type It, Speed Round, Word Rain, True or False, Word Guess
- **Translate & speak:** type English, hear it in Hindi
- **Calming music** (game-style piano on Indian ragas), with an on/off button
- Memory tricks, picture cards, a sounds guide, phrasebook, streaks, XP and a daily goal

Progress is saved on your own computer. Needs internet for the Hindi voice and translations; words you've heard once are saved for offline use.

## 🛠️ Build it yourself

```bash
bash build.sh           # Linux AppImage  -> ~/AppImages/Bolo-Hindi-x86_64.AppImage
bash build-windows.sh   # Windows package -> ~/Downloads/Bolo-Hindi-Windows.zip
```

The app is a small Python launcher (`src/bolo.py`, standard library only) serving an HTML/JS app (`src/app/`).
Pushing a tag like `v1.0` builds both downloads automatically with GitHub Actions and publishes a release.
