# Using the app

Back to the [README](../README.md). New here? Start with [First start](../README.md#first-start).

## Chats

Every Hermes agent (profile) is a contact, sorted into Needs you, Working and Online. Double-click one to open its window with its chats, grouped by project; every chat opens in its own Messenger-style window, with live replies and tool activity. **Add an agent** puts a new one in Hermes, and **Change model** sets an agent's default model.

When an agent asks for permission, you get a dialog with Hermes's exact options. Only your click answers it; Engine XP never answers on its own.

Stopping work:

- **Stop reply** stops the reply in progress. The chat stays open.
- Closing a chat window while the agent is replying also stops that turn.
- **Pause all agents…**, at the bottom of the contact list, runs `hermes pause` after you confirm: new work stops, turns already running finish. While Hermes is paused, Chats says so and offers **Resume**.

Your Hermes projects are folders on the desktop. Open one to see its chats grouped by agent, plus the project's real files (they open in your Mac's default app). **New Project** creates a project in Hermes.

## Board

A read-only view of your Hermes boards, in an Outlook-style task list with a reading pane. It shows the tasks from every board, done ones included, and you can open the chat of the agent working on a task. You can't change tasks from here; use Hermes for that.

## Skills

Control Panel > **Skills** shows which skills each agent has, laid out like XP's Add or Remove Programs. Pick an agent at the top; each skill shows whether it is on, off or always on, with the first lines of its description. Type in **Find** to narrow the list by name or description (Esc clears it). Click a skill (or use the arrow keys) to see its whole description, category, source and trust, and which other agents have a skill of the same name (**Also on**). **Turn Off** / **Turn On** changes that one skill for that agent only: Engine XP reads the agent's `skills.disabled` list with `hermes config get`, adds or removes that one name, writes it back with `hermes config set` and reads it again; if the list didn't change, you see Hermes's text in an error box. `hermes-agent` stays on (Hermes keeps it on for every agent). Changes apply to new chats; chats already open keep their current skills. The list is what `hermes -p <agent> skills list` prints. Hermes's list has no descriptions, so for the descriptions Engine XP reads one line, `description:`, from the top of each listed skill's own `SKILL.md`; it is the only Hermes file the app ever reads, and it goes away once Hermes can print the list with descriptions.

**Add New Skills** (left bar, or Option+N) searches the Hermes skills hub: type one word from the skill's name or what it does (for example `pdf`) and click **Search** (or press Enter). Hermes 1.1.0 looks for your text as one piece, so several words usually find nothing. Engine XP runs `hermes -p <agent> skills search --json -- <your text>` and lists the results in Hermes's order, with their trust level and the first lines of their description; click one to see the whole description, its source, where it comes from (the identifier `hermes skills install` takes) and which of your agents already have a skill of that name (**Installed on**). If Hermes fails, its text is shown as is in an error box. Hermes 1.1.0 prints an empty result both when nothing matches and when the hub can't be reached, so "No skills found" can also mean you are offline.

## Wingy

Wingy is the assistant on your desktop. When an agent needs you, Wingy says so in a balloon, with a button that takes you to that chat. Wingy also tells you when an agent has finished, keeps a log, and sends a macOS notification when Engine XP isn't in front. Click Wingy to see everything that's waiting. Wingy never answers anything for you.

## Wingy's Patience

A card game for while your agents work: our own game on Klondike rules, with our own cards. The status bar shows "N agents working" (running Board tasks), and Wingy still pops up over the game when an agent needs you.

See also: [Your own icons and wallpaper](icons-and-wallpaper.md).
