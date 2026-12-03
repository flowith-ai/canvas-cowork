/** What `help` prints. */
import { packageUrl, VERSION } from "../lib/version.ts";

export const HELP = `canvas-cowork — work on a Flowith 3.0 canvas. Every card you make shows up live on the user's canvas.

  node dist/canvas-cowork.mjs <command> [args] [--flags]   (Node 18+ or bun; or npx -y ${packageUrl(VERSION)})

SET UP      login [--agent claude-code] [--site flowith.io] [--no-open] [--code]   Flowith's sign-in page in the browser:
            one click on Allow (none when allowed lately); a link and a code only when the browser is elsewhere
            whoami · credits · spent [--since 30m] · logout
FLOWITH     tools [tool…]                Flowith's hosted tools (the ones an app's own Flowith connection has), their input
            call <tool> '{"arg": …}'     run one, answered as the tool answers (- reads the JSON from stdin)
CANVASES    canvases [search] · new "title" [--open] · use <canvas|url> · rename canvas "title"
            open [--handoff]              open in the default browser, or return the URL for the agent's browser
SEE         look [words] [--kind image] [--status running] [--by codex]  card refs, placement and links
            read <card…> [--full]        full prompt / text / media of cards
            shots [card…] [--full]       download previews to look at (Read the files)
            save <card…> [--out dir]     download originals / text
MAKE        image "prompt" ["prompt"…]   [--model] [--ratio 16:9] [--size 2k] [--n 4] [--ref card|file|url]… [--transparent]
            edit <card> "change" ["change2"…]  new pictures made from that one, beside it [--model] [--ratio] [--size] [--title]
            vary <card> [--n 3]           run a picture, clip or text card's prompt again, beside it
            retry [card…]                 run failed cards again in place (all failed cards when none named)
            video "prompt"               [--model] [--first card|file] [--last …] [--ref …]… [--duration 5] [--resolution 720p]
                                         [--ratio] [--no-audio] [--draft] [--extend clip] [--edit-video clip]
            text "prompt"                [--model a,b,c] [--ref card]… [--system "…"]
            speech "words"  · music "style"   [--model] [--voice id] [--for card] [--lyrics "…"] [--duration s]
TOOLS       upscale <card> [--to 4k] · cutout <card> · expand <card> --ratio 16:9
ARRANGE     add <file|url…> · note "text" · write <card> "text" · move <card> --to x,y | --right-of c | --below c
            arrange <cards…> --as row|column|grid  ·  arrange <group>  ·  group <cards…> --name "…" · ungroup <group>
            rename <card> "title" · link <from> <to> · unlink <from> <to> · copy <card> · delete <card…>
            wait [card…]
            (note, write, rename, group, ungroup and delete change the cards' files in the canvas folder under your
            name: write a text card after reading it; a card changed since your read is refused, read it again)
ON CANVAS   (run by the user's open canvas window, as Flo's operations are)
            selection (get refs selected in the browser) · focus <refs…> (show cards in the browser)
            tidy [refs…] [--as row|column|grid|left|top|hdistribute…] (no refs: Organize)
            split <ref> --rows 2 --cols 2 · angles <ref> [--angles low,closeUp,wide,side,back,high,overShoulder]
            relight <ref> --preset window|golden|blueHour|neon|rim|noir|studio|candle
            lipsync <clip> --with <sound> · motion <clip> --with <picture> · soundtrack <clip> [--voice "text"]
            breakdown <clip> [--layout] · character <picture> --name "Mia" [--subject animal] · cut <refs…>
            stage "scene idea" [--cast refs] · shoot <stage> [--shots all] · do <operation> --input '{…}'
MODELS      models [image|video|text|audio] · models <id>
FOLDER      sync <dir> [--watch] [--every 2] [--message "…"]   keep a directory in step with the
            canvas's shared folder: changes here go back as a new version, others' come down; a conflict is held
            here with <<<<<<< markers until resolved

Placement   new cards sit beside --near <card> (or the first --ref card), else in free space; several
            results form one group (--group "name"); --into <group> adds to an existing group.
Cards       a card is named by its ref (first 8 hex of its id, shown by look), a longer id prefix, or its title.
References  in prompts, name references @image1 @image2 @video1 @audio1 in --ref order; the CLI rewrites
            them to each model's own naming (Seedance 图片1, Kling @image_1, image models 图1/image 1).
Global      --canvas <ref|url>  --json  --quiet  --no-wait  --timeout <s>
            --dry-run (making commands, add, note, delete: show the request and credits; send nothing)
            --agent <claude-code|codex|…> (auto-detected)  ·  env FLOWITH_URL, FLOWITH_CANVAS, FLOWITH_HOME
`;
