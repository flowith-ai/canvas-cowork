/** What `help` prints. */
import { packageUrl, VERSION } from "../lib/version.ts";

export const HELP = `canvas-cowork — work on a Flowith 3.0 canvas. Every command that makes or changes something is a call of
Flowith's hosted tools (the ones a host's own Flowith connection has), with the same prices and answers.

  node dist/canvas-cowork.mjs <command> [args] [--flags]   (Node 18+ or bun; or npx -y ${packageUrl(VERSION)})

SET UP      login [--agent claude-code] [--site flowith.io] [--no-open] [--code]   Flowith's sign-in page in the browser:
            one click on Allow (none when allowed lately); a link and a code only when the browser is elsewhere
            whoami · credits · spent [--since 30m] · logout
FLOWITH     tools [tool…]                Flowith's hosted tools (an app's own Flowith connection has the same): each by name
            and title; named, each whole with its input
            call <tool> '{"arg": …}'     run one, answered as the tool answers (- reads the JSON from stdin)
CANVASES    canvases [search] · new "title" [--open] · use <canvas|url> · rename canvas "title"
            open [--handoff]              open in the default browser, or return the URL for the agent's browser
SEE         look [words] [--kind image] [--status running|failed] [--by codex]   the canvas map, or the cards that match
            read <card…>                 a card in full: what made it, its text or media (pictures saved to look at)
            shots [card…] [--full]       download previews to look at (Read the files)
            save <card…> [--out dir]     download originals / text; --layers: a layered picture's layers too, with
                                         layers.json (where each sits), to recompose in code and add back
MAKE        image "prompt" ["prompt"…]   [--model a,b] [--ratio 16:9] [--size 2K] [--quality low] [--n 4] [--ref card|file|url]…
                                         where the model offers them (list_models; with no --model, Flowith picks one):
                                         [--transparent] [--format png|jpeg|webp|svg] [--web-search] (looks things up
                                         first) [--video <clip>] [--pdf <file>] (as context)
            edit <card> "change" ["change2"…]  new pictures made from that one, beside it [--model] [--ratio] [--size] [--title]
                                         [--mask mask.png] (white: may change; black: stays; the picture's size), and
                                         --transparent, --format, --web-search, --video, --pdf as above
            vary <card> [--n 3]           a picture, clip or text card's prompt run again, beside it [--model] [--ratio]
            retry [card…]                 failed cards again (all failed cards when none named): a clip in place, a picture
                                         or text card beside the failed one
            video "prompt"               [--model] [--first card|file] [--last …] [--ref …]… [--duration 5] [--resolution 720p]
                                         [--ratio] [--no-audio] [--draft] [--extend clip] [--edit-video clip]
            text "prompt"                [--model a,b,c] [--ref card]… [--system "…"]
            speech "words" [--for clip] [--voice <sound card>]  ·  music "style" [--lyrics "…"] [--duration s] [--for clip]
            Music defaults to Suno, including timed sections. One price covers both takes.
            Seed Audio handles --model seed-audio, --for, --voice, vocal mixes (--lyrics or --vocals) and speech.
TOOLS       upscale <card> [--to 4k] [--model <upscaler>] (--to 2k|4k|8k: that model's sizes) · cutout <card>
            expand <card> --ratio 16:9
ARRANGE     add <file|url…> · note "text" · write <card> "text" · move <card> --to x,y | --right-of c | --below c
            arrange <cards…> --as row|column|grid  ·  arrange <group>  ·  group <cards…> --name "…" · ungroup <group>
            rename <card|group> "title" · link <from> <to> · unlink <from> <to> · copy <card> · delete <card…>
            wait [taskId|card…]           work started with --no-wait, or cards still generating
            (the canvas is a folder, a card a file, a group a folder: note, write, rename, group, ungroup, link, copy and
            delete change it in your name; write a text card after reading it, and a card changed since is refused)
ON CANVAS   (run by the user's open canvas; with none open: needs_canvas, with the URL to open, then run it again)
            selection (the cards selected in the browser) · focus <cards…> (show cards in the browser)
            move, arrange and tidy [cards…] [--as row|column|grid|left|top|hdistribute…] (no cards: Organize)
            split <card> --rows 2 --cols 2 · angles <card> [--angles low,closeUp,wide,side,back,high,overShoulder]
            relight <card> --preset window|golden|blueHour|neon|rim|noir|studio|candle
            layers <card> [--count 3-6] (拆图层: one new card that keeps its layers; save it --layers)
            lipsync <clip> --with <sound> · motion <clip> --with <picture> · soundtrack <clip> "music" | --voice "words"
            breakdown <clip> [--layout] · character <picture> --name "Mia" [--subject animal] · cut <cards…>
            stage "scene idea" [--cast cards] · shoot <stage> [--shots all] · do <operation|tool> --input '{…}'
MODELS      models [image|video|text|audio] [--canvas c]   price, and whether your credits pay (list_models)
            models <id>   one model's full limits
FOLDER      sync <dir> [--watch] [--every 2] [--message "…"]   keep a directory in step with the
            canvas's shared folder: changes here go back as a new version, others' come down; a conflict is held
            here with <<<<<<< markers until resolved

Placement   new cards sit beside --near <card>, else beside what they are made from; --group "name" puts the results in
            one group once made, --into <group> in an existing one.
Cards       a card is named by its path in the canvas folder (look and read show them), its ref (the first 8 characters of
            its id), a longer id prefix, or its title.
References  in prompts, name references @image1 @image2 @video1 @audio1 in --ref order; Flowith gives each model its own
            naming (Seedance 图片1, Kling @image_1, image models 图1/image 1).
Paying      work within the user's ask-above limit runs at once; above it the answer is needs_budget with its price: once
            the user agrees, \`call open_budget '{…}'\` and run it again with --budget <id>.
Global      --canvas <ref|url>  --json  --quiet  --no-wait  --timeout <s>  --budget <id>
            --dry-run (making commands, add, note, delete: the calls it would make and their price; nothing is made)
            --agent <claude-code|codex|…> (auto-detected)  ·  env FLOWITH_URL, FLOWITH_CANVAS, FLOWITH_HOME
`;
