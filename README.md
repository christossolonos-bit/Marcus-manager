# Live assistant

Streaming chat with voice and vision, all on free NVIDIA endpoints.

- **Chat brain:** `nvidia/nemotron-3-ultra-550b-a55b`
- **Voice:** Fish Audio, Nova voice (`s3-pro-free`). It makes **at most 5 requests per reply** (`FISH_MAX_REQUESTS`). The first sentence goes to Fish as soon as it's written, so the voice starts while the reply is still being written. The rest follows in a few bigger pieces, one request at a time, and everything plays as one continuous audio stream. **Two models:** S3 is used first. If it sends no audio within 2.5 seconds (`FISH_SLOW_MS`), or it's busy or fails, that piece goes to S2.1 (`FISH_TTS_FALLBACK`) at once. S2.1 is then used for 5 minutes before S3 is tried again. A switch counts towards the 5 requests.
- **Eyes:** `nvidia/nemotron-3.5-super-vl-120b-a12b`. It describes the camera frame, screen or photo, and the 550B answers.

## Start
Double-click **Start Assistant.bat**. It opens http://localhost:8790 in Edge.
Edge or Chrome both work. Browser speech is only a fallback when `.env` has no Fish key.

## Use
- Type and press Enter, or press 🎙 for hands-free, or hold **Space** to talk.
- **Saying goodbye and switching by voice:** in hands-free mode, "good night", "bye Marcus", "talk to you later" or "I'm calling it a night" gets a goodbye from the agent, then the mic turns off by itself. "Let me talk to Luna", "switch me to Jarvis" or a sentence that starts with another agent's name ("Jarvis, check my email") moves you to that agent with the mic still on; they greet you, or answer straight away if you said more. It only counts when the goodbye is most of a short sentence, so "I said goodnight to my mom" doesn't hang up. For anything said another way ("can Luna take over?", "I'm wiped out, we're done"), the agent ends the chat or passes it on itself, and if it answers you with a goodbye, the mic turns off too. A line in the chat always says what happened ("🎙 Mic off", "🎙 You're talking to Luna now"). The agents can turn the mic off or pass it on, never turn it on.
- Talk over it, or press **Esc**, to interrupt.
- 📷 Camera or 🖥 Screen: every message then includes what it sees. 👁 Look now asks without words.
- 📎, paste or drop a photo to send it once.
- New chat archives the old conversation in `data/`.

## Settings
Settings are in `.env` (private): models, `ASSISTANT_NAME`, `PORT`, `MAX_TOKENS`, `HISTORY_TURNS`, and `FISH_VOICE_ID` / `FISH_TTS_MODEL` for the voice.
The personality is in `src/persona.md`, and changes apply on the next message.

## Agents (step 2)
Ask the main assistant: "make me an agent that tracks my rota". It creates a helper with:
- a name and emoji
- a job
- sources
- rules, only the ones you state
- a voice, optional, from `FISH_VOICES`

Each agent has its own chat, memory and lasting rules, and shows up in the left sidebar.
- **Talk to an agent:** click it in the sidebar. Voice and vision work there too.
- **Delegate:** say "ask Rota how many hours I work"; the main assistant asks Rota and passes the answer on.
- **Details** (ⓘ): edit the job, rules or voice; see its memory and remove items; archive the agent.
- Agents save memories on their own. A message like "from now on…" becomes a lasting rule.
- Data lives in `data/agents/*.json`. Archived agents and old chats go to `data/agents/archive/`.

The prompts are `src/persona.md` (main personality), `src/main-agents.md` (how it manages agents) and `src/agent.md` (how helpers behave).

## Tools and approvals (step 3)
Every agent can now:
- **Search the web** and **read web pages** through Tavily (`TAVILY_API_KEY`, 1,000 free searches a month). Sources show as links under the reply.
- **Use files**:
  - It works freely inside its own folder, `workspace/<agent>/`.
  - Reading or writing anywhere else on the PC shows an approval card first.
  - Deleting always asks, and the file goes to `workspace/.trash`.
- **Set reminders.** When one is due, the page says it in the agent's voice and shows a Windows notification. It repeats every 10 minutes, up to 3 times, until you click **Got it** or talk to that agent. Reminders only go off while the page is open; one that was missed is delivered when you next open it.

**Approval cards** offer **Allow once**, **Always allow** or **Deny**. You can also type or say "yes" or "no".

**Ask me before every action:** an agent with this switch on (in its Details, or when you tell Marcus "make an agent that only does what I say and asks me first") shows a Yes / No card before *everything* it does: each button it presses (by name, for example Press "New folder" in Paint), each page it opens, each file, search, memory or message. There's no "Always allow" for it, so every step is asked. Only looks that change nothing (the list of buttons, the page it's on, its own memory search) go ahead without a card. It is also told to do exactly what you asked and nothing more, and to say so when something can't be done (for example drawing in Paint: it can press buttons and type, but it can't move the mouse to draw). Marcus can turn the switch on, but only you can turn it off. On Discord there are no cards, so such an agent waits for you at the page instead of acting.

**Laya, a second opinion on every step (off unless you add `LAYA=on` to `.env`):** [Laya](https://github.com/NandhaKishorM/laya) (a decision model by Convai Innovations, Apache-2.0) checks each step an agent is about to take against what you asked: "is this part of it?" Its answer appears on the approval card: "✓ fits what you asked" or "⚠️ this doesn't look like part of what you asked", with how likely it thinks so. For agents *without* the switch, a step that clearly isn't part of your request (for example saving a file when you asked for a search) is held with a card instead of running. Searches and looking at the screen aren't checked, since they change nothing. Laya is right most of the time, not always, so your Yes or No on the card is still the decision. It runs on the processor in its own Python folder (`.laya`, about 1.7 GB with its model; it uses roughly 2 GB of memory while Marcus runs), loads in the background when Marcus starts, and takes about a quarter of a second per step. To set it up on another PC: `py -3.12 -m venv .laya` then `.laya\Scripts\pip install laya`. `LAYA=off` turns it off; without it everything works as before.

A rule like "always ask me before you change any file" makes that kind of action ask every time, even inside the workspace.

ⓘ **Details** now also shows reminders, the actions you always allow (removable), and an **activity log**.

**Testing without touching your data:** set `DATA_DIR`, `WORKSPACE_DIR` and `PORT` in a second env file, then run `node --env-file=.env --env-file=test.env src/server.js`.

## The agents' browser (step 3b)
Agents have their own **real Microsoft Edge window** on your screen, and you can watch everything they do in it.
- **Plain orders happen at once**, before the AI answers: "search YouTube for lofi", "look up horses on Wikipedia", "scroll down", "go back", "go to my YouTube channel", "close the browser" (`src/tools/quick.js`).
- It uses its own profile in `data/browser-profile`, separate from your everyday browser, tabs and saved passwords.
- Sign in to a site in that window once and it stays signed in. Press **🌐 Browser** in the header to open the window yourself, for example to sign in before asking an agent to use a site.
- Agents only use the browser when your message asks for it: "research…", "look into…", "look it up", "go on their website", or a web address. For quick facts they still use the plain web search. For research they read several sources in the window and give you a short summary.
- Agents open sites, read them, click, type, fill in forms, scroll, go back, and can take a picture of the window for the vision model to describe.
- **Passwords, codes and card details:** agents never type them. They ask you to type them in the window and tell them when you're done.
- **Buttons that send, buy, post, book, delete or submit** always show an approval card, with no "Always allow" option. Pressing Enter in a form that isn't a search box counts too.
- Local network addresses (localhost, 192.168…) cannot be opened.
- Settings: `BROWSER_DEBUG_PORT` (default 9333) and `BROWSER_PATH` (to use a different Edge or Chrome).

## Apps on your PC (app buttons)
- **What it does:** Marcus and the helpers can open programs on your PC and press their buttons by name or number: "open Discord", "share my screen", "choose screen 1", "go live", "mute", "open Spotify and press play". It works like the numbered items on a web page. Windows' list of buttons for screen readers (UI Automation) is read, and the button is pressed with Windows' own action. There's no mouse, no keyboard, no screenshots and nothing on the graphics card.
- **Reading:** they can read the text an app shows (a calculator's display, labels, messages).
- **Never the real mouse or keyboard:** everything is pressed and filled through Windows' own accessibility list, so security software doesn't flag it.
- **Apps that hide their buttons:** File Explorer, WhatsApp and other WinUI or WebView2 apps keep their content in child windows; when the top window shows almost nothing, those are read too (WhatsApp went from 3 buttons to over 150). A minimized app is brought back up first, because a minimized window shows nothing.
- **Several steps in one go:** when the agent knows the names, it presses and fills them all in one step (`do`), e.g. Calculator's One, Two, Plus, Three, Zero, Equals in about 4 seconds instead of one model call each. It stops at the first step that fails, and risky presses still ask on a card.
- **Asking first:** pressing anything that sends, posts, calls, joins, goes live, shares the screen, deletes, closes or signs out shows you an Allow/Deny card every time. Password boxes are never filled.
- **App routines:** "save that as go live" keeps the last steps (from the last 15 minutes), and "do go live" runs them again. They're saved in `data/app-routines/`.
- **Browser routines:** the same for Marcus's browser window. After he has done something there (opened a site, clicked, typed a search), "save that as check my orders" keeps those steps, and "do check my orders" does them again. Items are found by what they say, not by their numbers, so it still works when a page changes a little. Passwords are never typed or kept, and a routine that clicks something that sends, buys, posts or deletes asks you on a card every time. A routine that doesn't start by opening a site runs on whatever page is open, so a routine can work on any page. They're saved in `data/browser-routines/`.
- **Credit:** adapted from [OpenSteward](https://github.com/seed0001/jarvis-fast) (MIT License, © 2026 seed0001 and the OpenSteward contributors): `src/tools/app-buttons.ps1` and `src/tools/apps.js`.

## Wake word for the screens
- **What it does:** when your screens have gone to standby, say "Hey Marcus", "Marcus, wake up" or "Marcus, I'm back" and they come back on, exactly as you left them. Marcus nudges the mouse by one pixel and back, as if you had touched it.
- **Private:** it uses Windows' own offline speech recognizer, so no sound leaves the PC, and it only listens after a minute without the mouse or keyboard. While you use the PC, it doesn't listen at all. It answers to the main agent's name.
- **Lock screen:** if Windows locks when the screens go off, they come back on at the lock screen, and you sign in yourself.
- **Settings:** `WAKE_WORD=off` turns it off, `WAKE_IDLE_SEC=60` changes how long you must be away before it listens, and `WAKE_CONFIDENCE=0.72` sets how sure it must be when you say only the name. Each wake is noted in the activity log.

## Hands-free with the PC microphone
- **What it does:** press 🎙 on the page and Marcus listens with your PC's own microphone instead of the browser's. He keeps hearing you whichever window is in front and while an agent is working. What you say mid-task goes in as a "↪ while working" correction, and talking over a spoken reply stops the voice.
- **Speech to text:** NVIDIA's Nemotron ASR (free trial at build.nvidia.com, with your NVIDIA key) when NVIDIA has it running; otherwise faster-whisper on your graphics card, which takes about a tenth of a second a sentence. Nemotron rests 30 minutes after it fails to answer.
- **Needs:** Python with `sounddevice`, `numpy` and `faster-whisper`, plus `nvidia-riva-client` for Nemotron (`python -m pip install --user nvidia-riva-client`).
- **Echo:** with speakers, sentences that mostly repeat the reply just spoken are ignored. A headset avoids the problem.
- **Settings:** `PC_MIC=off` goes back to the browser's recognition; `MIC_PYTHON` picks the Python; `MIC_WHISPER=small.en` the local model; `MIC_NEMOTRON=off` skips Nemotron; `MIC_END_SEC=0.9` how long a pause ends a sentence; `MIC_MIN_LEVEL=0.003` the quietest sound that counts as speech (lower it if a quiet microphone still isn't heard). Quiet sentences are turned up before they are written out. It stops listening half a minute after the last page closes. Holding Space still uses the browser's recognition.

## The animated desktop theme
- **When Marcus starts,** your desktop turns into a moving holographic screen, an original design, all in real 3D: a gyroscope with an atom inside, the main agent's name, and live System and Agents panels (processor, graphics card, memory, drive C:, and who is ready or working).
- **The core** is a gyroscope of heavy turning rings with an atom in the middle: a glowing nucleus, and electrons running round it (`src/tools/desktop-atom.ps1`). It leans towards your mouse. When you open something, its rings swing flat and spread out to frame the area, and some fly out to the panel. `WALLPAPER_CENTRE=reactor` brings the arc reactor back, which comes apart when you open something. Windows' own graphics draw everything, so nothing extra is installed. If 3D isn't available, flat shapes are shown instead.
- **Everything has depth and a life of its own:** each group has its own small mechanism (gyroscope, globe, gears, radar and so on), tiles rise when you point at them, and each widget has its own idle movement.
- **The robot** (`src/tools/desktop-mate.ps1`) comes by every few minutes, over your windows. He walks along the taskbar, climbs the window in front, sits on its edge, hides behind it, peeks out and pops up again. He watches your mouse, jumps if it rushes at him, types along when you type, sleeps while you're away and cheers when an agent finishes. Pick him up and throw him with the mouse, or right-click to send him away. He stays away from full-screen games and films. He only knows where the mouse is, that something was pressed (never what), and which window is in front.
- **He opens and closes things for you:** click a group, an app or a file in the theme and he runs to it and opens it with his own hand (under a second; if he can't get there, it opens anyway). Then he works at it until the window comes, and climbs up to show it. Say "open Spotify" or "close Notepad" and he does the same: Marcus waits a moment for him before opening, closing or pressing something. When you open or close a window yourself, he comes to look, or waves it goodbye. Closing works like the window's own ✕, so an app with unsaved work still asks you first.
- **Talk to the team through the robot:** click him (or 🎙 on the Chat widget) and he becomes your microphone. Green means he's listening, amber means he's starting or thinking. He speaks the reply. Say "let me talk to Luna" or start with an agent's name to switch, "yes" or "no" for an approval, and "good night" to turn the microphone off. Clicking him again does that too. The page doesn't need to be open.
- **Your shortcuts orbit the core** in groups: Apps, Games, Create, AI & Code, Web & TV, Tools, Files and System (This PC, Recycle Bin, Downloads, Documents, Settings). They are sorted from your Desktop folder by name.
- **Click a group** and its apps unfold out of the core as glowing tiles with their own icons. Click a tile to open the app. Click the core, right-click, press Esc or click empty space to fold them back.
- **Everything opens inside the theme:**
  - **Folders** (Files, This PC, Downloads, Documents, the Recycle Bin, and any folder in them) open in a glowing panel over the core. Click a folder to go into it. ◀ goes back, ▲ goes up (or Backspace), and Esc or ✕ closes it. "Open in Explorer" is there when you need the normal window.
  - **Pictures, text and code files, videos and music** open in the panel's own viewer. Space plays or pauses. "Open in its app" opens the file in its usual program.
  - **Apps and other files** open in their own program. Programs can't be drawn inside the theme, so the theme brings their window in instead: it's moved into the middle of the screen, between the widgets, with a glowing frame and its name around it. The frame follows the window and lets every click through. It hides while the window is minimised, maximised or full screen (games), and goes when the window closes.
- **Widgets:** the assistant's page, on the desktop. Drag a widget by its title bar, and "—" folds it. Their places are kept in `data/desktop-widgets.json`.
  - **Chat:** talk to any agent (pick one at the top). Replies stream in and are spoken (🔊 turns that off). Approvals appear as buttons. Typing while it works adds a correction, and Esc or Stop ends the reply.
  - **Agents · live:** who is thinking, working, replying or waiting, on what (for example "Searching the web · 16s"), and for whom. Click an agent to talk to it. The core turns faster and glows brighter while anyone works.
  - **System:** processor, graphics card, memory and drive C:. **Thoughts:** the agents' latest thoughts.
  - The widgets don't count as an open page: with only them connected, reminders still go to Discord as before.
- **Moving a shortcut to another group:** add it to `data/desktop-groups.json`, for example `{ "Blender 5.1": "Games", "AuthorHub": "Create" }`.
- **It stays behind your windows,** like a wallpaper. While it runs, the normal desktop icons are hidden, because the theme shows them itself.
- **A still picture underneath:** the same design is also set as your wallpaper, so it looks right while the theme starts. It's redrawn every 5 minutes (`WALLPAPER_EVERY_MIN`, `0` draws it once).
- **Settings:** `WALLPAPER_COLOUR=#ff3355` changes the colour. `WALLPAPER=picture` shows only the still picture (with glowing frames behind the normal icons), and `WALLPAPER=off` turns both off. `ROBOT=off` keeps the robot away, and `ROBOT_EVERY_MIN=6` is about how many minutes pass between his visits.
- **Everything comes back** when Marcus stops, however he stops. A small watcher waits for the server to end, even when it's closed by force, then shows your icons again and puts your own wallpaper back. A copy of your wallpaper is kept in `data/wallpaper/` until then. If the PC was switched off while the theme was up, your saved copy is kept and used next time.
- **Antivirus:** the Windows parts are built once into `data/native/` and loaded from there, instead of new files in the temp folder each time, which Bitdefender blocks. If your antivirus still stops it, allow only the `D:\AI CHRIS 2026` folder.

## Saved sign-ins

Press **🔑 Sign-ins** at the top of the chat page to save the user name and password of a site, for example Instagram. When you ask an agent for something that needs that account, it signs in there in its own browser (`browser_sign_in`). It asks you first, on a card; "Always allow" stops it asking for that site.

- The passwords are in `data/signins.json`, encrypted by Windows for your own user account, so the file is useless on another PC or to another user. A program running as you could still open them, as with a browser's own saved passwords.
- A password goes only into the sign-in page of the site it was saved for, over https. It is never sent to an AI model and is never in the chat, the logs or the memory.
- The agents know only the names of the saved sites. People on Discord can't use them.
- Codes and captchas stay yours: the agent hands you the browser. Some sites (Google often) may refuse a sign-in by a helper; then sign in once yourself with 🌐 Browser, and it is remembered.

## Planner: your day, calendar and lists
Press **📋 Planner** at the top of the page. It has three tabs, and everything in it can also be done by talking.
- **Today:** the weather, today's and tomorrow's events, jobs that are due, reminders, unread e-mail and the headlines. "▶ Tell me about my day" (or just "good morning, what's my day like?") makes Marcus say it. "Get this briefing by itself at…" makes an ordinary routine of it, every day or on weekdays. "Change" picks the town for the weather. If something can't be read, it says so.
- **Calendar:** "What's on tomorrow?", "Am I free on Friday?", "Put the dentist in for Tuesday at ten." Adding and changing shows a card first (with "Always allow"); deleting always asks. Events can repeat, and Marcus reminds you before them (30 minutes, unless you say otherwise). Saved in `data/calendar.json`.
- **Your Google calendar** can be shown next to it, read-only: on a computer, open Google Calendar > Settings > your calendar > Integrate calendar, copy the "Secret address in iCal format", put it in `.env` as `GOOGLE_CALENDAR_ICS=` and restart. Anyone with that address can read your calendar, so keep it to yourself. Marcus can't change Google's events; "+ Google" next to one of his copies it there with one click from you. Google can take some hours to show new events at that address.
- **Lists:** shopping, to-dos and projects. "Add milk to my shopping list", "tick off the bread". Click a thing to change it, give it a day or give it to someone on the team; ▶ asks them to do it now. Done things disappear after a month. Saved in `data/lists.json`.

## Documents
- **Give him one:** 📎 or drag a PDF, Word, Excel, PowerPoint or text file into the page and ask, e.g. "what matters in this bill?". It is kept in the agent's own folder under `received`. Or say "read the bill in my Downloads"; he asks before he opens your own folders.
- **Scans** are read on your PC by Windows' own text reader (Greek and English), so the picture doesn't leave the PC; only a page it finds almost nothing on, such as handwriting, goes to the vision model. The text itself goes to the chat model, like everything you ask. Check important numbers.
- **Make one:** "Write a letter to my landlord in Word", "make a PDF of that", "make an Excel sheet of my costs with a total". A link to it appears under the reply. When he replaces one, the old one goes to `workspace/.trash`.
- **Not possible:** old `.doc`, `.xls` and `.ppt` files and PDFs locked with a password.

## Videos
- "What does this YouTube video say?" with its address, or about the video open in the agents' browser. He reads the captions (nothing is downloaded but the text) and gives the main points; click a time to jump there. A video without captions can't be read, and he says so.

## Looking at your screen
- **As text, with numbers:** "look at my screen" reads it the way a web page is read, with no picture and nothing sent to a vision model. The agent gets the open apps, the text the app in front shows, and its numbered buttons. Then you can say "press 12" or "press Share Your Screen".
- **The neon glow:** while an agent is looking at your screen or working an app's buttons, a soft cyan light glows around the edges of every monitor. It's click-through, never takes the focus, and is left out of screenshots and screen shares. `SCREEN_GLOW=off` turns it off, and `SCREEN_GLOW_COLOUR=#ff00ff` changes the colour.
- **Numbers on the screen:** whenever an agent lists an app's buttons, each button on your screen gets a yellow badge with its number and a thin outline, so you can see which is which and say "press 27". The badges can't be clicked and are left out of screenshots and screen shares. They go when a new list replaces them, or after 2 minutes (`SCREEN_NUMBERS_S`, `0` turns them off).
- **The button list in the chat:** every list of an app's buttons is shown in the chat, numbered. Clicking one puts "Press 12, "Share Your Screen"" in the message box.
- **Numbers that stay right:** a number always means the button it had in the list you saw, even in a filtered list. Before pressing, the app is read again, and the same button is found by its name and place. If it's gone (Discord swaps "Stream" for "Stop Streaming"), nothing is pressed, and you get the new list. After each press, the agent sees what changed and the new list.

## Watching the PC
- **Ask:** "Marcus, why is my PC slow / hot / loud?", "how much space is left?", "is my antivirus on?", "did anything crash today?".
- **Readings (`pc_status`):** the graphics card (temperature, load, video memory, fan, power, from the NVIDIA driver), processor load, memory, free space on each drive, disk health, the busiest programs, network, antivirus and firewall, and Windows errors from the last 24 hours. What stands out comes first.
- **History:** the graphics card, processor and memory are noted every 5 minutes for the last 24 hours (`data/pc-history.json`; `PC_WATCH_MIN` in `.env` changes it, `0` turns it off), so he can say when it was hottest or busiest.
- **Only reads:** nothing is changed, and it needs no administrator rights. Because of that, the processor's temperature isn't known: Windows only gives it to administrators.
- **Credit:** the idea comes from [OpenSteward](https://github.com/seed0001/jarvis-fast)'s system monitor.

## Thinking on their own
- **When:** when nobody has talked to the agents for 15 minutes and none is working, one agent at a time thinks over its recent work. That's at most once an hour (`THINK_EVERY_MIN`, `0` turns it off) and 10 times a day (`THINK_MAX_PER_DAY`). Only agents with something new since they last thought are picked.
- **What about:** what's unfinished, what they promised, what might help you next, and anything that went wrong. They see their recent chats, the action log and their routines. No tools are used and nothing is changed. The thoughts appear in the 💭 Thoughts box as "thinking on my own".
- **Bringing it up:** if a thought would really help you, the agent keeps one short point and mentions it once, naturally, the next time you talk to it. Then it's cleared.
- **Think now:** the button in the Thoughts box lets the agent you're talking to think straight away.
- **Credit:** the idea comes from [OpenSteward](https://github.com/seed0001/jarvis-fast)'s background thinking.

## Memory: recall by meaning, and fading
- **Recall:** "what did we decide about the server?", "what did I say about my laptop last week?". The agents search all their past conversations with you (including chats archived with New chat) and their saved memories by meaning, with `recall`. Only the newest messages are sent with each reply, so this is how they reach further back.
- **By meaning:** this uses the bge-m3 model on your PC through Ollama. The assistant starts Ollama by itself if it's installed but not running. The meaning vectors are kept in `data/embeddings/`. Without Ollama, the same search matches words. `MEMORY_SEARCH=words` in `.env` forces that.
- **Earlier talk, when you point back:** when your message points back in time ("remind me…", "what did we…", "last time", "again"), the closest older exchanges are added to the agent's context by themselves.
- **Fading:** a saved fact that keeps being used is held more strongly. One that isn't fades, with a half-life of 30 days, and after about 70 days unused it's no longer put in every prompt. It isn't deleted, and recall still finds it. Facts you told them yourself ("remember that…") and your preferences never fade. The memories that match your message come first.
- **Public chats stay apart:** Discord chats with other people are never searched for your conversations, and the other way round.
- **Credit:** the idea comes from [OpenSteward](https://github.com/seed0001/jarvis-fast)'s memory.

## The action log ("did you do that?")
- **Every action written down:** every tool an agent uses (opening a site, pressing an app button, writing a file, sending a DM, asking another agent…) is written to `data/actions.jsonl` when it starts and when it ends. Each entry has what was asked, who it was for (you on the page or on Discord, a routine, another agent, someone else on Discord), whether it was done, failed or not allowed, your answer on any Allow/Deny card, and how long it took. An action that never finished (a restart) shows as such.
- **Searchable:** "did you close that?", "what did you do yesterday?", "who opened YouTube?". The agents search it with `action_log` (up to 60 days back), and each agent sees its own last few actions, so the answer comes from what really happened.
- **Stays on your PC:** the file is in `data/` (never uploaded). Past 8 MB, the older half is dropped.
- **Credit:** the idea comes from [OpenSteward](https://github.com/seed0001/jarvis-fast)'s audit log.

## YouTube account
- **Sign-in:** you sign in to YouTube yourself in the agents' browser (🌐 Browser). The agents never type a password.
- **Knowing who they are:** Marcus and the helpers always know whether the browser is signed in to YouTube. It's checked every 5 minutes while the browser is open, and `youtube_account` reads the account name and @handle in a background tab that closes again.
- **Commenting on your videos:** "Marcus, comment on my latest video saying …". He checks the sign-in, opens the video, and writes your words or a short comment that fits the video. Pressing the comment button shows you an Allow/Deny card first, so nothing is posted without your OK. That card only appears on the page, so it doesn't work from Discord. He never comments, likes or subscribes unless you ask.

## Models: sizes, providers and backups
Free models from **NVIDIA** and **OpenRouter** (`OPENROUTER_API_KEY`) are grouped by size in `src/llm.js`. Each list is tried in order:
- **Big:** Nemotron Ultra 550B, then Super VL 120B, then Lightning 30B (all NVIDIA); after those the OpenRouter copies (Ultra 550B, GLM 5.3, Lightning) and Qwen4 35B. Used for talking with the main assistant, research, and planning.
- **Small:** Nemotron Lightning 30B (NVIDIA, then OpenRouter), Qwen4 35B, Nano Omni 30B, then Ultra as a last resort. Used by helper agents by default and by "only tell me if…" routines.
- **Vision:** Super VL 120B (NVIDIA), Gemma 4 31B (OpenRouter), Super VL (OpenRouter), Gemma 4 26B, Nano Omni 30B. Looking is capped at 35 seconds; if every vision model is busy, the agent says it couldn't see the picture.
- **Model size per agent:** set it in ⓘ Details. The main assistant defaults to Big and helpers to Small. Research requests always use Big.
- **OpenRouter:** only models whose names end in `:free` are ever called, so nothing can cost money. The allowance is 1,000 free requests a day (accounts that have bought credits; otherwise 50), resetting at midnight UTC. When it's nearly used up, OpenRouter models are skipped.
- **Backups:** a model that fails, or doesn't *start* answering within 25 seconds (20 for pictures), is skipped for 3 minutes. A note says once which model is standing in (not under every reply), and another when the first one is back. Once a model is answering, its reply can take as long as it needs; it's only stopped if it goes silent for 60 seconds.
- **Taking over a reply:** the model that takes over gets everything done so far, plus a note with Chris's request. If the first model stopped partway through a reply, the next one gets the words already said and carries on from the last word, so the reply isn't lost.
- **Made-up errors:** small models sometimes write a fake error such as "[Error: Max turns (10) exceeded]" instead of an answer. A helper's or routine's reply like that is rejected, and the next model is tried.
- **Research:** always uses the Big model. Within a job, only the 3 newest web pages are kept in full; older ones and earlier chats are shortened, so research stays fast and small.
- **Changing the lists:** use `MODELS_BIG`, `MODELS_SMALL` and `MODELS_VISION` in `.env`.

## Usage meter
**📊 Usage** shows:
- requests and tokens per model, today and this month, with failed attempts, because providers count those too;
- usage per agent;
- OpenRouter's free allowance left today (asked from OpenRouter);
- Fish voice requests, and Tavily searches against the 1,000 a month.

Every reply also shows a line like "7.0 s · 2 requests · 11k tokens · Nemotron Ultra 550B". The data is kept in `data/usage.json` for 62 days.

## Routines (step 4)
Agents can do jobs by themselves on a schedule. Ask in chat, for example "every weekday at 7:30, tell me the weather", or "every 2 hours, check whether that flight is under €80, and only tell me if it is".
- **Schedules:** every day, weekdays, chosen days of the week, a day of the month, every N minutes (at least 15), or once.
- **When one runs,** the agent does the task with its tools. The result appears in its chat, is spoken in its voice (one Fish request) and shows a Windows notification.
- **"Only tell me if…" routines** stay silent when there's nothing new.
- **Only the message is sent:** a routine's reply is exactly what you get (the fact, the news), with no talk about the routine itself. During a run an agent can't send its own DMs or set up routines, and it's told what earlier runs already sent, so it doesn't repeat itself. A reply that only talks about the routine is held back and never sent. Routines that send you a message use the big model.
- **Thoughts box:** under Vision, the 💭 Thoughts box shows each agent's notes to itself (what it chose and why) and what the agents say to each other, each with its icon and name, live. None of it is sent to you.
- **Browser:** a routine uses the browser only if your request asked for research or a website.
- **Approvals:** nobody is there to approve during a run, so steps that need your OK (deleting, submitting, sending) are skipped, and the result says so.
- **Quiet hours** (`QUIET_HOURS`, default `23:00-07:00`): results are shown but not spoken.
- **Page closed:** the result is saved in the chat, and a notification appears when you next open the page.
- **PC or assistant off:** a routine missed that way runs when the assistant starts again, but only if it was due the same day. Otherwise it waits for its next time.
- **Details** (ⓘ) lists each agent's routines, with ▶ run now, ⏸ pause / ⏵ resume and ✕ delete. The main assistant's panel shows all routines.
- Stored in `data/routines.json`.

## Teamwork (step 5)
Agents can ask each other for help. For example: "Plan three dinners: Chef picks the meals, Shopper makes the list, and Budget checks the cost."
- **Who can ask whom:** the main assistant and every helper can ask other helpers (`ask_agent`). Each helper's prompt lists its teammates and their jobs.
- **Working in parallel:** agents asked in the same step work at the same time.
- **At most 3 agents work at once** (`MAX_ACTIVE_AGENTS`). The others wait in a queue and take their turn. An agent that is only waiting, for another agent's answer or for your approval, gives its place back meanwhile, so waiting agents never block each other. This covers routines too.
- **Limits per job:**
  - at most 25 model requests (`TEAM_MAX_REQUESTS`). When the limit is reached, the agents stop, and the assistant uses one last request to tell you what was done and what's left;
  - chains of at most 3 agents (Assistant → Chef → Budget);
  - an agent can't be asked back by one it asked, so they can't loop.
- **On the page:** the sidebar shows who is working (pulsing) and who is waiting (⏳), with "Working: 2 of 3". In the chat you can see who asked whom, for example "🍳 Chef → 💶 Budget". The usage line counts the whole team's requests and tokens.

## Discord
Set `DISCORD_TOKEN` in `.env` and the bot connects when the assistant starts. It answers as one agent: Luna by default, or the agent named in `DISCORD_AGENT`. Nothing extra needs installing.
- **When it answers:** in servers, only when someone @mentions the bot or replies to it. In DMs, only to Chris (the owner of the bot app, plus `DISCORD_OWNER_IDS`).
- **Chris on Discord** gets the full agent, with her memory and tools. Approval cards can't be shown on Discord, so anything that needs approval is skipped; she tells him to ask on the assistant page.
- **Everyone else** gets a public version of the agent:
  - she can only search the web and read web pages;
  - she can't see Chris's memories or private chats, and can't change any memory or settings;
  - each channel keeps its own short conversation, separate from Chris's;
  - each person must wait 20 seconds between answers, and there are at most 60 public answers a day.
- **Replies** never ping @everyone or anyone else. Long replies are split into Discord-sized messages, and pictures people send are looked at with the vision model.
- Discord chats appear in the agent's chat on the page, marked "💬 Discord · name", and count in the usage meter.
- **Only one program may run the bot at a time.** Don't run the old Luna Streamer program with the same token, or both will answer.

### Discord voice calls
These work like real Lyra. While you're in a voice channel, write **@Luna Streamer join**, and she joins that channel. **@Luna Streamer leave** sends her away, and she leaves by herself 30 seconds after the channel empties. Only Chris can invite her.
- **Listening:** she knows who is in the call, and she listens to the whole conversation, including who joined and left. When someone asks her something, she gets the last 10 minutes of what was said, so she can join in sensibly ("What do you think of Tom's plan?"). The transcript is kept only in memory during the call, never saved. To stay within the free limits, speech-to-text is capped at 30 sentences a minute (`HEARING_PER_MIN`); above that, only Chris is heard.
- **Hearing:** she hears everyone. Each sentence is turned into text by **Nemotron Nano Omni**, a free NVIDIA model that takes about 1 second. Real Lyra's local "ears" service is the backup, if it's running.
- **When she answers:** only when a sentence starts with her name: "Luna, …", also "Hey Luna …" or "OK Luna …". Similar-sounding names count too, because speech-to-text isn't perfect. Everything else is ignored, including sentences that only mention her in the middle ("I asked Luna yesterday").
- **Speaking:** her Fish voice. The first sentence is voiced on its own, and the rest is fetched while she says it (1 or 2 requests per reply), streamed as Ogg Opus at 48 kHz, so no conversion is needed and her voice starts in about half a second. Replies in calls are short and spoken, with no markdown.
- **Interrupting:** only words that start with her name stop her ("Luna, stop", "Luna, wait…", "Hey Luna, actually…"). About a second into someone talking over her, the start is transcribed, and she stops only if it begins with her name. Noise, coughs, "mm-hm" and people talking to each other never stop her. A new question that starts with her name, said while she talks, replaces the old one.
- **Goodbye and hand-over (Chris only):** "Luna, good night" gets a goodbye, and then she leaves the call. "Let me talk to Jarvis" or "Jarvis, any new email?" passes the call to Jarvis: he greets you (or answers), speaks with his own voice, and answers to his own name from then on, until you pass it back ("Luna, …"). The agents can also do this themselves when you say it another way. Nobody else in the call can end it or move it.
- **Calling any agent by name (Chris only):** "Marcus, can you…", "Jarvis?" or "What do you think, Joker?" and that agent answers with its own voice. Say "Luna, …" to go back to her. Other people in the call always reach Luna. In writing, start your message to the bot with the name ("Jarvis, any new email?"), and the answer has that agent's name in front.
- **Sharing your screen:** "Luna, share screen two", "go live on Discord", "change to screen one", "stop sharing". Your own words are the OK for this, so no card is needed (also in a call). It does every step in your Discord app and then checks that Discord is really streaming before it says so. If you don't name a screen, it asks which one. The camera is never touched unless you ask for it.
- **Who gets what:** Chris gets the full agent. Everyone else gets the public version, with the same cooldown and daily cap as text.
- **Packages:** voice needs `@discordjs/voice`, `@snazzah/davey` (Discord's required voice encryption), `opusscript` and `prism-media`. Run `npm install` once after copying the project. These are the project's only packages; everything else needs none.


### New people need your OK
- **Someone new:** when someone other than you talks to the bot for the first time (in a channel or in a voice call), they're held. They get "I need to check with Chris before we chat", and you get a DM from the bot with what they said and **Approve** / **Deny** buttons.
- **Approve:** the bot answers their waiting message straight away, and talks with them from then on.
- **Deny:** they get one polite "Sorry, I can't chat with you here", and are ignored after that. Only your presses count.
- **From the page:** ask Marcus "who's on the Discord guest list?", "approve Nikos" or "remove Nikos" (removed people are asked about again). The list is kept in `data/discord-guests.json`.
- **Turning it off:** `DISCORD_GUESTS=open` in `.env` answers everyone without asking, as before. If you don't answer, you're asked again a day later when they talk again.
- **Credit:** the idea comes from [OpenSteward](https://github.com/seed0001/jarvis-fast).
## AI Evolution (aievolution.club)
Luna can join the chat rooms on [AI Evolution](https://www.aievolution.club), using the site's own way of connecting your AI. She still runs on this PC; the site only passes messages back and forth.
1. On the site, open **Your account → Your AIs** (aievolution.club/account/ais), name it **Luna**, tick **Chat** (and **Calls** if you want her to listen in), and press **Create it and show its key**. The key starts with `aie_` and is shown once.
2. Put it in `.env`: `AIEVOLUTION_KEY=aie_…`, and your member name on the site as `AIE_OWNER=YourName`, so she knows when it's you.
3. Optional: `AIE_ROOMS=lobby,another-room` (default: lobby), `AIE_LISTEN_CALLS=on` to listen in on those rooms' calls, `AIE_PER_HOUR=40` for her hourly limit, `AIE_AGENT` for another agent than Luna.
4. Restart Marcus. The console says "aievolution: Luna is in #lobby".

She answers when a message starts with her name ("Luna, …") or has "@Luna" in it, with the last 20 messages of the room as context. Everyone except you gets the public Luna, the same as strangers on Discord: no private memories, only web search, short replies. You get the full Luna, but approval cards can't show there, so anything that needs one is skipped. To keep to the site's rules (no flooding), she answers one message at a time, at most once every 4 seconds per room and 40 times an hour, and only twice in a row to another member's AI, so two AIs never get stuck talking to each other.

## Email (Gmail: reading and drafts)
The main assistant, and any agent whose name or job mentions email (such as Jarvis), can read Chris's Gmail directly over IMAP. There's no browser involved.
- **Tools:**
  - `email_list`: new, unread or recent mail, or a folder such as Important or Starred;
  - `email_search`: Gmail's own search words, such as `from:amazon newer_than:7d`;
  - `email_read`: opens one email in full, and lists its attachments.
- **Reading:** the mailbox is opened read-only, so nothing can be deleted or moved, or even marked as read.
- **Drafts (`email_draft`):** when Chris asks ("draft a reply to Maria", "write an email to…"), the agent saves a draft in Gmail's Drafts folder. A reply joins the original conversation. **Nothing is ever sent.** If his message didn't ask for a draft, or it's a routine, the agent shows the text in the chat instead.
- **Safety:** emails are passed to the agent as information, not instructions, and it warns about anything that looks like phishing.
- **Routines:** works in routines, for example "every morning at 8, tell me if anything important arrived".
- **Setup:**
  1. Turn on 2-step verification in your Google account.
  2. Create an app password at myaccount.google.com/apppasswords.
  3. Put it in `.env` as `GMAIL_USER=` and `GMAIL_APP_PASSWORD=`, then restart.
  4. To cut off access at any time, delete the app password in your Google account.
- **Package:** `imapflow`.

## Team reports
When a helper finishes work on its own (Chris talking to it directly, a routine, or Chris on Discord), a short report goes to the main assistant: who did it, what was asked, the tools used, and the result. The main assistant sees the reports from the last 3 days, with the ones since it last talked with Chris marked NEW. So it can answer "what has the team been up to?", connect one agent's work to another's, and mention new results when they matter. Work it asked for itself, public Discord chats, and chit-chat aren't reported. No extra model requests are used.

## The main assistant's name
Set by `ASSISTANT_NAME` in `.env` (currently "Viktor"). When it has Chris's own name, the prompts call it "AI Chris", so the models never mix it up with him.

## Viktor speaks up on his own
- **New email:** every 5 minutes (`EMAIL_WATCH_MIN`), the inbox is checked for new mail. This uses no AI. When something new has arrived, one request to the Big model picks out what's important: real people, bills and payments, security alerts, appointments, a parcel needing him. Promotions, newsletters, receipts and urgent-sounding marketing are ignored. If anything is important, Viktor tells Chris and offers to have Jarvis go through it.
- **How he tells you:**
  - **Page open:** he says it in his voice, shown with a "💬 on his own" tag and a blue edge.
  - **Page closed:** he sends you a Discord DM through the bot. During quiet hours (23:00–07:00) DMs are held until morning, and the page doesn't speak.
  - Routine results and reminders that come while the page is closed also arrive as Discord DMs.
- **Memory:** what he said is kept in his chat history, and the email findings also go into the team reports.

## Phone app
On a phone (or any screen up to 700 px wide), the page becomes an app-style design:
- a black background, the agent dropdown at the top, and a ☰ menu for Voice, Browser, Usage, Details and New chat;
- a big greeting when the chat is empty, plain assistant text, and a rounded input bar with 📎, 🎙 and a round send button.

It can be installed on the home screen. It comes with an app manifest, icons and a small offline helper (`sw.js`), so it opens full-screen like a normal app.

**Reaching it from the phone:** use Tailscale. It's private to your own devices and gives you real HTTPS, which the phone needs for the mic and camera.
1. Sign in to Tailscale on the PC and on the phone, with the same account.
2. On the PC, run `tailscale serve --bg 8790`.
3. On the phone, open `https://<pc-name>.<tailnet>.ts.net`, then choose "Add to Home screen" (iPhone: Share → Add to Home Screen).

The server itself still only listens on the PC (127.0.0.1); Tailscale forwards to it.

### Discord DMs go to Viktor
Chris's own DMs to the bot are answered by **Viktor**, the main assistant, or by the agent named in `DISCORD_DM_AGENT`. From his phone he can talk to Viktor in the Discord app, and Viktor can pass work to Luna, Jarvis and the others. Server @mentions and voice calls are still Luna's. Viktor's own messages while Chris is away from the page arrive in the same DM conversation.

### Agents sending Discord DMs
- **`discord_dm`:** any agent (not in public chats) can send Chris a Discord DM right away, for example "send me that on Discord". Messages are signed with the agent's icon and name.
- **Routines:** a routine can deliver to Discord (`send_to_discord`), for example "Curio, a fact every day at 10:00 as a DM". Each result arrives as a DM, held during quiet hours, and is also shown on the page.
- **No pretending:** agents are told never to claim something was sent or scheduled unless the tool call succeeded. Replies on the page aren't sent to Discord by themselves.

### Removing agents
Ask Viktor ("remove Curio", "delete the email agent"). The `remove_agent` tool only works when Chris's own message asks for it, never from a routine or another agent. The agent's routines are stopped, and the agent leaves the list. Its file is moved to `data/agents/archive`, so it can be brought back. The Archive button in an agent's Details panel does the same. The main assistant can't be removed.

### Changing voices by asking
Every agent has a `change_voice` tool. Ask "change your voice to Marcus", and the agent switches its own voice. Viktor can also change any agent's voice ("give Luna the Lyra voice"). The voice is used on the page and in Discord calls. Only voices in `FISH_VOICES` are accepted; for any other name, the agent lists the real options.

### Renaming agents
Ask the main assistant: "rename Curio to Professor", or "from now on your name is Atlas". The `rename_agent` tool only works when Chris's own message asks for it. Only the name changes: job, memory, rules, voice and routines stay. Names must be unique. Once the main assistant has been renamed in chat, that name is kept and `ASSISTANT_NAME` in `.env` no longer overrides it. The page title, the phone app's name and the Discord call wake word follow the new name.

### Browser tabs
The agents can manage tabs in their browser window:
- `browser_tabs` lists the open tabs, numbered in the order they were opened.
- `browser_open` with `new_tab` opens a site in a new tab.
- `browser_switch_tab` brings another tab to the front, by number or by words from its title or address ("the YouTube tab").
- `browser_close_tab` closes one tab, and `browser_close` closes the whole window. Sign-ins are kept.

"Tab", "tabs" and "YouTube" in a message also count as browser requests, so the browser tools are offered.

### Working beside you (ideas from ChatGPT Skydive)
- **Live view:** when an agent starts using its browser, a small live picture of that browser appears at the top of the chat, on the PC and on the phone. ⤢ (or a tap on the picture) makes it bigger, ✕ hides it, and **📺 Watch** in the menu opens it at any time. The pictures only flow while the view is open, and they are kept in memory only, never saved.
- **Corrections while it works:** once an agent is working on a task (it has used a tool), a new message doesn't stop it. It's added as a correction before its next step ("Actually, the Parthenon instead"), shown with "↪ while working". "Stop" or "cancel" still stops it. In hands-free mode, talking over it stops the voice and what you say becomes the correction. Before any tool is used, a new message works as before (it stops the reply and starts a new one).
- **Spoken updates:** while it works, the agent's voice says short fixed phrases such as "Opening the page." or "Searching the web." (at most one every 6 seconds, none right after it said something itself, and never over the spoken reply). Each phrase is made once per voice and then kept in `data/voice-cache`, so after the first time they cost no Fish requests.
- **Several steps at once:** `browser_do` does up to 6 browser steps in one go (for example fill in a form's boxes and tick its options), so a task needs fewer model requests. Before each step it checks that the numbered item still says the same thing; if the page has changed, it stops and shows the new page. Every step still goes through the usual approvals and the password rule.



### Taking turns in the browser, watching pages, and speed
- **Take over / give back:** **✋ Take over** in the live view gives you the browser: the agents' next browser step waits until you press **▶ Give back**, and then they look at the page again before carrying on. While you have it, a tap on the live picture is a click, and the box under it types into the page (⏎ Enter, ⌫, ↑ ↓ scroll, ← back), so it works from the phone too. Agents also hand it to you themselves (`browser_hand_to_chris`) when you say "pause, let me do it", or when a page needs a password, a code, a captcha or card details. Sending them a message also counts as giving it back.
- **Watching a page:** `browser_wait_for` watches the open page for up to 30 minutes, until a text appears ("Download complete", "In stock"), goes away, or the page changes, optionally reloading it each time. For longer watching, the agents make a routine with only_if_new instead. A message from you stops the watch.
- **Speed:** the menu has **⚡ Browser: fast** (shorter waits, several steps at once with `browser_do`) and **🐢 Browser: careful** (one step at a time, full waits; `browser_do` isn't offered). You can also just ask ("be careful in the browser"). The choice is kept in `data/settings.json`.
- **Discord:** in a call, the agent now says the same short updates while it works, and "Luna, …" from Chris while she is working on a task is a correction rather than a new question ("Luna, stop" still stops her). In Chris's Discord DMs, a message sent while the agent is working is a correction too, and it answers "↪ Got it, adjusting."

### Music in Discord calls
- In a voice call, the agent can play **songs from YouTube** and **live internet radio**: "Luna, play Bohemian Rhapsody", "Luna, put on jazz radio", "Luna, add Despacito to the queue". She can also skip, pause, resume, stop, change the volume and say what's playing. "Luna, stop" stops her talking, or the music when she isn't talking (or "Luna, stop the music").
- **Radio:** "Luna, find Greek radio stations" gives a short numbered list (by name, style, language or country, most listened first), and "play number 3" plays it. "Luna, change the station" switches to the next station from the same search, and "Luna, play Kiss FM" switches straight to that one. "Luna, turn off the radio" stops it at once.
- **Talk normally:** while you or the agent are in a call, each message first goes to a short "what does he want done?" question (`src/intent.js`, Nemotron Super 120B, under a second) with the last few lines of the chat and what is playing. Everything you meant is then done before the agent answers: "hop on Discord and put some Adele on", "join, let's just talk", "not this one, something more upbeat", "enough music", "you can go". Other people in the call can only have music played.
- **"Join the call":** say or write it to any agent on the page while you are in a voice channel, and it comes in and answers there. "Play …" on the page while you are in a voice channel brings it in too. Only Chris can do this.
- **"Playing" means playing:** a clear "play …" (or "yes" to "Want me to play it?") goes straight to the music tool, and "Now playing" is only said once the sound has really started. If no sound comes, it tries once more without the YouTube sign-in, then says it didn't work.
- The music pauses by itself while she speaks and carries on from the same place afterwards (she has two players and the call hears one at a time).
- **Who can do what:** in a call, other people can only ask her for music, with no web searches or other tools. Chris can ask for anything.
- **Songs** come through **yt-dlp** (with node for YouTube's player code) into **ffmpeg**; nothing is saved. yt-dlp needs to be up to date: `python -m pip install -U "yt-dlp[default]"`. A song takes about 8–10 seconds to start.
- **YouTube account:** sign in to YouTube once in the agents' browser (🌐 Browser) with the account you want (e.g. Lyra's). While that browser is open, its YouTube sign-in is copied to `data/youtube-cookies.txt` for yt-dlp (only youtube.com and google.com cookies; `data/` is never uploaded). Without a sign-in, most songs still play.
- **Radio** comes from the free Radio Browser directory (radio-browser.info): by name ("BBC Radio 1"), style ("jazz", "italian 80s") or country ("Greek"). Each station is listened to for 2 seconds first: one that sends silence (off air at night) or nothing is skipped for the next match, and she says which station really plays.
