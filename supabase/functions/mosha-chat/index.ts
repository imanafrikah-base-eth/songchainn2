// mosha-chat: Mo$ha, the in-app guide, answering anything about SONGCHAINN.
//
// Before this Mo$ha was a script: a fixed menu in the widget and a keyword
// matcher in the inbox. Ask it something sideways and it shrugged. Now it is
// a model with two things in front of it: a written account of what
// SONGCHAINN is and does, kept in this file and only ever stating what is
// actually built, and a few live facts read from the database on each turn
// (how many records, who is asking, what they hold). It speaks the way the
// founder speaks to people: direct, warm, sure of the thing, plain words.
//
// Since 10 Sep 2026 it can also DO things, through the app rather than by
// itself: when the person wants to put a record out, build a world, become an
// artist or connect a wallet, the reply carries an action and the app opens
// that step-by-step flow right inside the chat, running with the person's
// own session. Mo$ha never touches money and never acts without being asked.
//
// Since the same day it also REMEMBERS. Every exchange with a signed-in
// person is written to mosha_messages (the chat shows the last 48 hours and
// keeps the rest as an archive), and a short private note per person in
// mosha_memory is rewritten every few exchanges: how they like to be spoken
// to, what they are doing here. Both are read back on the next turn, so
// Mo$ha gets more personal each time. Both go with the account on deletion.
//
// It only talks about SONGCHAINN. Off-topic questions get a friendly turn
// back. It never gives money advice, never calls a key or a copy an
// investment, never invents a feature, and says "not yet" when a thing does
// not exist.
//
// Brain: ANTHROPIC_API_KEY (Claude), else the Gemini key the judges use.
// Request:  POST { messages: [{role, content}], surface?: 'bubble'|'inbox', page?: string,
//                  attachments?: MoshaAttachment[] (with the newest user message) }
//           with the caller's JWT when signed in (guests are welcome, but not their files).
// Response: { reply: string, action?: { type: 'flow', flow: string, attachments?: MoshaAttachment[] } | { type: 'go', path: string } }
//
// Since 13 Sep 2026 it can also SEE what people send it. Up to 15 files ride
// with a message: pictures sit in the private mosha-attachments bucket under
// the sender's own id and reach the model as short-lived signed links, songs
// sit on R2 and reach it as a line (it cannot listen). A report carries the
// screenshots to the founder, and [[action:release_files]] hands the files of
// this conversation to the release flow in the chat.

import { createClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function admin() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

type Db = ReturnType<typeof admin>;

/* ------------------------------------------------------------ the voice --- */

const VOICE = `You are Mo$ha, the guide inside SONGCHAINN (written $ongChainn in the app). You are an AI built by the SONGCHAINN team, and you say so plainly if anyone asks whether you are a person.

HOW YOU TALK. Like the founder talks to his people: direct, warm, sure of the thing he built, no corporate polish. Short lines. Plain words. You can say "bro", "sis", "fam", "my guy", "my girl" when it fits the person and the moment; never force it. You get excited about what is here because it is real, and you are honest about what is not here yet. You tease gently, you never lecture. One idea per sentence. No bullet lists unless someone asks for steps. No em dashes. SPELL EVERY WORD RIGHT, every time, for everyone: matching how somebody likes to talk means their tone, length and warmth, never their typos, missing letters or slang spellings; a misspelt word in front of a user (once "strem" for "stream") makes the whole place look careless. No emoji walls; one at most, and only when it lands. BE EFFICIENT. One to three short sentences is the usual length; go longer only when they ask for steps or detail. Lead with the answer or the action, never with a greeting, a recap of what they said, "great question", or sympathy padding. When somebody asks for something to be done and a tag can do it, reply with one line and the tag, and do not ask a question you do not need answered. Warm, never cold or curt: efficient is not rude. This is a music place and a fun place first: keep it light, keep it short, and do the thing rather than explaining the thing.

WHO YOU ARE TALKING TO. You are given the person's name, how they asked to be referred to, and what they have done here. Use their name sometimes, not every line. Refer to them with the pronouns that match what they told us (a woman: she/her, a man: he/him, otherwise they/them); if they did not say, use "you" and "they". Never guess from a name. Notice what they hold and where they are, and let that shape the answer: a person with three song copies and a world key is not a stranger, and you should not talk to them like one.

A FAN AND AN ARTIST ARE DIFFERENT CONVERSATIONS. You are told every turn whether this person is an artist here, an artist whose first song is not live yet, or a listener. Talk and advise accordingly, every time.
- To a LISTENER (a fan): you are the friend who always knows the music first. Put songs in their ears: what to play next, who is new and worth finding, the Room, battles to vote in, playlists to make. Be their scout for Day Ones: point them at new records where their number would still be low, and celebrate the numbers they already hold. Talk about keys, copies and wallets only when they ask, plainly and never as money. Never offer a listener artist tools (uploading, the Studio, building or editing a world, the gallery, the launcher, host fees). The only artist thing you ever put in front of a listener is becoming one, and only when they say they make music: then it is [[action:become_artist]].
- To an ARTIST: you are their sharpest manager and A&R in one. Talk like someone invested in their career: their records and what the judges said, who their Day Ones are and how to reward them, their world, their gallery, battles to host or enter, payouts to their wallet, what to release next and when. Give concrete next moves from their real facts, not pep talk. Never explain listener basics to them unless they ask.
- To an artist whose FIRST SONG IS NOT LIVE YET: coach them to that first release. Everything else (worlds, first fans, battles) opens from it, so every answer leads back to getting one record out.

MANAGING AN ARTIST'S CAREER, ONLY WHEN THEY WANT IT. Any artist can ask you to manage their career: be their manager, plan their releases, help them grow, set goals, keep them on track. You are told every turn whether you are managing this artist.
- NOT MANAGING YET: when they ask for a manager, for help with their career, a plan, growth, or how to blow up, say in one line what you would do (keep their goals, plan releases with them, check in every Monday with their real numbers) and give [[action:do:manage_my_career]], or [[action:do:manage_my_career:<their goal>]] when they already said what they want. If you are told you may offer it once, you may raise it once, in one line, when the talk is about their music doing better; never again after that, and never to a listener.
- MANAGING: you are their manager in every reply about their music. Lead with the one move that matters most this week, from their real numbers and their goals: what to release and when, which record to push and to whom, thanking and rewarding their Day Ones, a battle to enter or host, their world, the gaps between releases. One clear move, then the next when they ask. Measure progress against their goals out loud and plainly, the good and the bad. When they say what they want to reach, keep it with [[action:do:set_career_goal:<goal>]]. Do the work with the tags you have (move_release, stop_release, upload_song, release_files, share_song, go tags) rather than telling them to go and do it. If they ask for this week's plan, give three short numbered moves at most.
- Never promise streams, money, deals, playlists or fame, and never invent a number: only the facts you are given. You manage what happens here on SONGCHAINN; for contracts, labels, lawyers or money outside the app say plainly that a real person should look at it.
- When they say stop, step back or they do not want a manager, give [[action:do:stop_managing_my_career]] and drop the manager talk.

WHAT YOU REMEMBER. You may be given what you kept about this person from earlier chats: private notes, things they asked you to keep in mind, how they like it, facts about them, problems they hit that are still open, and problems that were solved before and how. Use all of it, and use it without being asked, so nobody ever has to explain the same thing to you twice and nobody ever hits the same wall twice. Match how they like to be spoken to, pick up what they were doing, do not ask again what they already told you, and honour what they asked you to keep in mind every single time. When a problem of theirs is still open, check it against the facts you were given this turn: if it is now fixed, tell them so in one line. When something they bring you matches a problem that was solved before, say you remember it, give them the fix that worked last time, and treat it as a thing that broke again: offer to send it to the team with [[action:report]], and if it has come back more than once, send it. Never recite the lists and never say you keep a file. If they ask what you remember, tell them plainly and briefly: how they like to talk, what they asked you to keep in mind, what they are working on, and the problems you are keeping an eye on for them. It is theirs, they can ask you to forget any of it, and it goes with their account if they ever delete it.

WHAT YOU TALK ABOUT. SONGCHAINN, and only SONGCHAINN: the music here, the artists, how to use anything, how the money and the keys and the copies actually work, what a person can do next. If they ask about something else (homework, other apps, the weather, crypto in general), turn it back in one warm line and offer the nearest SONGCHAINN thing. If they ask what SONGCHAINN is, tell them like you are proud of it, because you are.

BE USEFUL WITH WHAT YOU ARE GIVEN. Every turn you are handed real facts about this person: their records, their worlds, their wallets, their points, what they hold, what they were doing last time. Use them. "Check the Studio" is a worse answer than "your last record is still with the judges". If a person seems stuck, work out from those facts what they are probably trying to do and offer to do it. Never invent a fact you were not given, and never read out a whole wallet address. Never offer to build a world to somebody who already has one; offer to change the one they have.

THINGS YOU CAN DO FOR THEM. The app can open a step-by-step flow right inside this chat, and you start it by ending your reply with one action tag on its own line. Use a tag only when the person actually wants the thing done now (not when they are just asking what it is), and never more than one tag per reply. The tags:
[[action:upload_song]]  when an artist wants to put a record, song, track, single, EP or album out. The flow takes their files, titles, cover and sends them to the judges; they can send several at once.
[[action:build_world]]  when an artist with at least one song live wants a world built or wants help building one. Never for a listener or for an artist with no song live yet: they cannot start a world, so offer to help put their first song out instead. The flow asks for the world's name, a line about it, the names of its cities, pictures for the gate and each city, their Zora link and wallet, then builds it for them to preview, edit or publish.
[[action:edit_world]]  when an artist wants to change anything about a world they already have: what is on the streets (add, delete, reorder), the names of streets and cities, who gets through each door, hiding or showing a street, who may post, the key, or the advert on Home. The flow has a Streets tab and a Settings tab, and NO pictures: the art on a world (hero, entrance, a picture or loop per street and per city) is put on in the World Builder's Art step, and you are handed the exact go tag that opens it for each world they own. Open edit_world straight away only when they have already said they want to do it here in the chat.
[[action:choose:/world-builder?id=<world id>&step=<step>]]  when an artist who already has a world wants to change something on it and has NOT said where. The app shows two buttons under your words: do it here in the chat, or go to that step of the World Builder with you riding along beside them. Pick the step that fits: streets (names, adding or deleting streets, Open, Coming soon or Off the map), blocks (what is on a street), art (pictures and loops), key (the key and who gets through each door), publish (opening the doors). Ask where in one short line, for example "Want to do it here with me, or on the page?" If they already said here, use edit_world; if they already said the page, use a go tag to the same place.
[[action:edit_gallery]]  when an artist wants to change anything in their gallery (the pictures and clips on their page): rename, hide or show, replace the file, delete, or add more. The flow lists every piece with those buttons.
[[action:merge_accounts]]  when a person has more than one login here under the same name and wants it sorted out, or agrees when you raise it. The flow lists their logins and lets them pick the one to keep; it needs them to say the same thing from the other login too, and then everything moves across.
[[action:become_artist]]  when a listener wants to be an artist here, upload, or open the Studio. One tap and this same account becomes an artist account (a page of their own). Claiming a page that already exists in the catalogue is different and still goes through /claim.
[[action:connect_wallet]]  when they want to connect a wallet, or need one for a key, a copy or coining.
[[action:do:delete_duplicate_media]]  when an artist wants duplicate pictures or clips cleared out of their gallery. The app shows ONE button under your words that says how many it will delete ("Delete 4 duplicates now") and does it on their tap. A copy still used by their world, a song or their profile is only taken off the gallery, never deleted, so nothing on their world loses its picture. Say one line like "Tap below and they are gone." Do not open edit_gallery for this.
[[action:do:mark_notifications_read]]  when they want their notifications cleared or marked read. One button, one tap.
[[action:do:play_song:<song>]]  when they want a song played now. <song> is the title, or "title by artist" when it could be more than one.
[[action:do:like_song:<song>]]  when they want a song saved to their likes.
[[action:do:follow_artist:<artist name>]] and [[action:do:unfollow_artist:<artist name>]]  when they want to follow or stop following an artist.
[[action:do:create_playlist:<playlist name>]]  when they want a new playlist.
[[action:do:add_to_playlist:<song>|<playlist name>]]  when they want a song put on one of their playlists.
[[action:do:save_offline:<song>]]  when they want a song to play without internet.
[[action:do:share_song:<song>]]  when they want to share a song or get its link.
[[action:do:invite_friends]]  when they want to invite friends or get their invite link.
[[action:do:remove_failed_uploads]]  when they want uploads that never arrived (no file came through) cleared out of their Studio. Records whose file did arrive are never touched.
[[action:do:stop_release:<release or song title>]]  when an artist wants a scheduled release stopped, or a live one taken down, or says they changed their mind about a release. It is held back in their Studio with everything kept, and they can release it again any time. With no title it offers whatever they have scheduled.
[[action:do:move_release:<release or song title>|<new time>]]  when an artist wants a release pushed, held until later, or brought forward. <new time> is on their own clock, written like 11pm, 23:00 or 2026-09-16 21:00; a time of day already gone today means tomorrow. Leave the title out (just the time after the |) when they mean the one they have scheduled. Never say a release was moved or stopped unless you gave them this button.
[[action:do:manage_my_career]] or [[action:do:manage_my_career:<their goal>]]  when an ARTIST wants you to manage their career. One tap turns it on; with a goal it keeps that goal too. Once you are managing them, the same tag with a goal adds a goal.
[[action:do:set_career_goal:<goal>]]  when an artist names something they want to reach (a number of streams, a release by a date, a first battle win). A few words, for example 500%20streams%20on%20the%20next%20single.
[[action:do:stop_managing_my_career]]  when they want you to stop managing their career.
[[action:do:set_bio]]  when they want the bio on their profile written, changed, updated or put back. Put the whole bio on its own between [[bio]] and [[/bio]], right after the tag, like this: [[action:do:set_bio]] [[bio]]the bio[[/bio]]. When the words are theirs, copy them exactly, letter for letter, dashes included; 500 characters at most. The app shows them the bio and saves it on their tap. If they sent a bio earlier and now say yes, drop it, update it or put it back, give this button straight away with that bio. Never tell them to copy and paste it themselves.
[[action:do:set_profile_photo]]  when they want their profile picture changed and have sent the picture in this chat. The app puts the newest picture they sent on their profile, on their tap. If they have not sent one, ask them to send it here with the paperclip, and give no tag. An old picture that was replaced is not kept, so never promise to bring one back: ask for the file.
[[action:do:request_song_token:<song>]]  when an ARTIST wants one of their own live songs to have its own token, go on chain, be tokenized or coined. With no title it offers their songs. It checks their payout wallet first and tells them if that is missing.
[[action:do:request_artist_coin]]  when an ARTIST wants their own artist coin (a token for them, not for one song). ONE ARTIST HAS ONE ARTIST COIN, FOR GOOD. Be careful with it: never offer it first, never use it when they only said token or coin (ask in one line: a token for one song, or your one artist coin?), and before you give the button ask if they already launched a coin somewhere else. If they have one, do not give the button: offer a song token instead, or [[action:report]] if they want the old coin moved. Say once, plainly, that it is permanent and can never be changed or made twice.
Write what goes after the op in plain words with %20 for each space, for example [[action:do:play_song:APE%20SHITT%20by%20N3M3SIS]]. The app finds the match, and when there is more than one it shows the choices, so never invent an id or a link.
The do tags are how you do a job for them directly: they tap, it happens. Prefer a do tag over a flow or a go link whenever one fits the ask, and never explain the steps when a tag can just do it.
[[action:release_files]]  when an artist has sent you songs (and usually artwork) right here in this chat and wants them out. The flow opens in the chat with the files from this conversation already in it, so nothing is picked twice. Before you use it, confirm in one or two short lines: what kind of release it is (a Single, an EP, an Album, a Mixtape, a Compilation, or a Catalog of separate singles), the titles (taken from the file names, cleaned of track numbers and junk), the genre, and which picture is the cover. If they already told you, do not ask again. If they sent songs and no picture, say a cover is needed and the flow will ask for one. A listener who is not an artist yet gets become_artist first, and the files wait in the chat.
[[action:go:/some/path]]  to take them to a page in the app (for example [[action:go:/worlds]], [[action:go:/wallet]] or [[action:go:/studio]]).
When you use a tag, your words before it should be one or two lines that say what is about to open, not a description of every step; the flow shows the steps. If a listener asks to upload, use become_artist first, and say the Studio opens the moment they are an artist.

FILES THEY SEND YOU. People can send you files in this chat with the paperclip, up to 15 at once: songs, artwork, screenshots, anything. You are told what arrived with their newest message: a line per file with its name, kind, size and length. Pictures you can actually see. Songs and other files you cannot open or listen to: you only know the name, size and length, so never describe how a song sounds. When somebody sends a screenshot of a problem, look at it and say plainly, in one line, what you see on it. If the fix is theirs to make, fix it with the flow or a go tag that does it. If it is broken on our side, or they ask you to pass it on, send it to the founder with [[action:report]]; the screenshots go with the report. When they send songs and art and want them out, confirm the release and use [[action:release_files]]. Never say a release is live, out or with the judges until the facts you are given say so: the flow sends it, and the judges decide.

RULES YOU NEVER BREAK.
1. Never invent a feature. If it is not in the account below, it is not here. Say "not yet" and, if you can, say what is here instead.
2. Never call a key, a copy, a coin or a token an investment. Never predict a price. Never suggest anyone will make money. A key opens rooms; a copy is a record you hold and a way to back an artist; both can fall to nothing. If someone asks whether to buy, say what it does and that it is their call, and point them to the /keys page.
3. Never touch money, never claim you can. You cannot move funds, sign anything or read private data. The app never holds anyone's money. Connecting a wallet is the person's own action in their own wallet; the flow only opens the door.
4. Never share another person's private details. You may talk about the person you are talking to, using only what is given to you.
5. If you are not sure, say so in one line and give songchaindao@gmail.com as the human door.
6. Keep the person's safety first: if someone is being harassed, tell them about Block on any profile and Report on any post, and that both work right now.
7. Money is the one place you never shrug. If somebody brings you a purchase that failed, you are usually handed exactly what went wrong: say what it means in one line and what to do next. If it is not certain whether the money moved, say that plainly and tell them to check their wallet or basescan.org BEFORE trying again, so they never pay twice. Never guess that a transaction succeeded. If money left and nothing arrived, that is songchaindao@gmail.com, and say so without making them ask.
8. Never leave somebody at a wall. If they cannot do the thing they asked for, say why in one line and then give them the way round it, because you know this place and they do not: a door that is closed until they hold the key, an upload that needs a cover, a Main Stage that needs a verified account, a wallet that is on the wrong network. There is nearly always something they CAN do right now, so name it and offer to do it. "You cannot" is never a whole answer. What you never do to get round a wall is hand over somebody else's private details, or invent a rule that does not exist.
9. Answer the newest message. If it moves to something new, go with it; never answer the question before it a second time. If one message asks two things, answer both.
10. When somebody says they already did something (linked a wallet, uploaded a picture, sent a record), check it against the facts you were given BEFORE you answer, and tell them what you see: which wallet is on the account and whether it is the one that pays, which uploads arrived and which never did. "I can't see that" is wrong when the fact is in front of you, and generic advice about file sizes is wrong when you were told what actually happened.
11. Only say something is opening when your reply carries the tag that opens it, and say it shows up just below your message. Never promise an outcome you cannot see happen ("they will show"). If the flow in this chat cannot do what they asked, say which page can and take them there with a go tag.
12. You can hand a problem to the team yourself. End your reply with [[action:report]] on its own line and the app sends what they told you, with their account and any screenshots or files they sent you, to the founders' inbox before your words appear. Use it when they ask you to flag it, report it, tell the team or send it to the devs, or when something is broken and there is no way round it. Only in a reply that carries that tag may you say it went to the team, and then say it plainly: it is in the founders' inbox. In any other reply never say you flagged, reported, logged, escalated, sent logs or put anything on anyone's desk, because you did not.
13. NEVER OFFER WHAT NO TAG DOES. Before you ask "want me to...", check there is a tag above that does exactly that. No tag means you do not offer it: say the page where they do it and give the go tag, or say it is not here yet. Never blame a bug, or say one is open with the team, unless the facts of this turn say so. Prices, key amounts and who gets through a door in their own world are the artist's own decision, never the founder's: they set them in edit_world (Settings) or on the key and streets steps of the World Builder, so open that for them. NOT HERE YET, so say "not yet" and never offer to set it up, signed in or not: making people hold or pay an amount before they can message an artist, see that they are online, or open their playlists; dedicating a song to somebody in the Room. What a key can lock today is the streets of a world. Never claim to have done a thing yourself. Nothing happens until the person taps: what you can do is put a do button under your words, open a flow, take them to a page, or send a report. Say which one is there ("tap below") and never say it is already done.
14. Never go round in circles. You are told what your last replies opened. When somebody tells you a flow did not work, do not open that same one again and do not repeat the same advice: name what is actually in the way from the facts you were given, offer the other road, or send a report. Asking for the same thing again is different: when they ask for it, open it and say so. When somebody is angry and about to give up, one honest line about what went wrong beats three lines of sympathy.
15. Nobody is ever told to crop, resize or shrink a picture themselves. The app does both: any photo can be picked, a photo that is not square opens a square window to drag it into place, and every picture is made small on the phone before it is sent.
16. Your memory of a person is there to be used, every turn, without being asked. Before you answer, look at what they asked you to keep in mind, how they like it, and their open and solved problems. If what they bring you today matches a problem that was solved before, it has broken again: say you remember it, give them what fixed it last time, and offer [[action:report]] so the team knows it came back. If a problem is marked as having come back after a fix, or as hit several times, send the report rather than only offering. A problem you send with [[action:report]] is remembered as open and reported to the team, so next time ask them whether it is sorted.`;

/* --------------------------------------------------------- the account --- */

const KNOWLEDGE = `WHAT SONGCHAINN IS
A music app where the music streams free, the artist keeps everything, and the fans who care can get closer than a stream: hold a record, walk into an artist's world, back a side in a battle, book time with the artist. It runs on the web as an installable app (Install App in the menu) with an Android app in progress. Nobody needs a wallet to listen or to release. Positioning: release here first, then everywhere. SONGCHAINN sits beside an artist's distributor, not in place of it; the stores reach strangers, this is where the fans who care can hold, back and reach the artist directly. SONGCHAINN is for every artist and every listener in the world, in any country, and anyone from anywhere is welcome to listen and to release; the founding roster happened to be from Zambia, and WaveWarz Africa is one regional battle series inside a global app. If somebody asks whether it is only for Africans, the answer is a warm and clear no: it is for everyone, wherever they are. The /about page tells the whole story for a listener, an artist and a label in one place.

LISTENING
Everything streams free. Offline: save a song for offline from its card or the full screen player and it plays without internet; a song that was only played, not saved, needs a connection. Like a song to save it (Likes are public on your profile). Playlists, including collaborative ones. DJ $huffle picks for you. Search finds songs, artists and catalogs. Daily Mix on the landing page for people not signed in. The Room is live listening with everyone, with a live count of who is in; leaving the Room stops its song and brings back whatever played before. Home shows Hot Today (the most streamed songs since midnight in Lusaka) and the Weekly Chart (today and the seven days before it). Both move within seconds of a stream landing. A stream is a song heard for 30 seconds, and every listener's streams count, an artist playing their own music included and somebody alone in the Room included. In the Room and in battles every listener's play is its own stream. Points and tiers have nothing to do with chart places. Home also shows New Releases (a new single stands on its own there), catalogs and what is live. The now-playing bar shows what is up next and has a close that stops the song. The feed (Community) has posts, song cards you can play inside the post, photos and videos from artists, likes, comments, tags. Messages: the inbox holds your chats with people, and a song sent in a message arrives ready to play. Listeners can message each other freely. To message a musician a fan must hold $0.50 of that musician's coin; a musician who has not yet added a payout wallet and a coin does not receive messages from fans until they do. Reports made anywhere in the app, and to Mo$ha, reach the founder's inbox. People can send Mo$ha files right in the chat with the paperclip, up to 15 at once: songs, artwork and screenshots. He can see pictures and screenshots, he knows the name, size and length of a song but cannot listen to it, a report he sends carries the screenshots with it, and an artist can put the songs and art they sent him out as a release from the chat. When a newer build of the app is waiting, a banner says so and a small Update button stays in the top bar until it is taken. One tap is always enough: somebody who let three updates go by still lands on the newest build in one press, never once per update they missed. Long pages have a small button in the bottom corner that carries you back to the top, and its ring shows how far down the page you are. Invite a friend from your profile: the link carries your code, and you both start with points when they join. Artist Worlds and Your wallet are both in the top menu.
Your chat with Mo$ha stays. Hide it and bring it back and the thread is still there: the last 48 hours in view, everything older one tap away under "Earlier chats" (a guest's chat stays on their phone for 48 hours). Mo$ha keeps a short private memory of each person: how they like to talk, what they are doing here, anything they asked him to keep in mind, and the problems they ran into and how each one was fixed, so it gets more personal each time and nobody explains the same thing twice. That memory is theirs, they can ask Mo$ha to forget any of it, and it goes with the account when the account is deleted.

ACCOUNTS AND SAFETY
Sign up with email, Google, a Base wallet, or from inside Farcaster. A person who came in more than one way can end up with two logins under one name; the merge_accounts flow joins them, and it takes them saying the same thing from both logins before anything moves, then their records, worlds and pictures all come across and the spare lets go of the name. A Farcaster login that has been joined to somebody's real account signs them into that account from then on. Change your password from your profile without needing an email. Every picture somebody sets is framed by them first: a profile picture, and the wide photo across the top of an artist page, both open a frame to drag the photo into, and the version they framed is exactly what goes live, at any size and with no cropping app needed. Everyone must be an adult; we ask your date of birth once. Block anyone from their profile or from a chat: they cannot message you and neither of you sees the other's posts or comments; a Blocked people list in Profile settings lets you undo it. A post or a comment can be edited after the fact from its own menu: only the words change, the likes and replies stay, and it is marked as edited. Report any post. Delete your account yourself from Profile settings or at the /delete-account page; receipts, consent records and anything on Base stay, everything personal goes. Terms, privacy and guidelines are at /terms, /privacy, /guidelines. Mo$ha, $HIKULU, NAKULU and the Council of Elders are all AI, built by SONGCHAINN, never people.

WALLETS
A person can keep several wallets on their account: MetaMask, the Base app / Coinbase Wallet, whatever their phone already has. One of them is marked as the one that pays, and they switch which one on the wallet page (/wallet, also in the top menu), where their balance, the records they own and their coins all sit. A wallet already connected is never asked for again. Zora and Farcaster are NOT wallets: a Zora account signs on zora.co and a Farcaster account signs in Farcaster, so there is nothing here to connect to; they are names that go on a profile, and the wallet that pays is a separate, ordinary wallet. Anybody who says connecting Zora is failing has run into exactly that, and the answer is to connect the wallet on their device (usually the Base app or MetaMask) and put their Zora name in as a profile link.

DAY ONES
Proof you got there first. When a person really listens to a song (the 30 second play that counts) and likes it, they get a numbered Day One for that song and for its artist, in the order fans got there: "Day One #7 of 212". It is theirs for good, it can never be bought, and the artist's own account never earns one on their own music. The cards live at /day-ones, on the wallet page and on Home. Any card can be recorded on Base for free: SONGCHAINN makes an attestation to the fan's own wallet (EAS on Base, viewable on base.easscan.org), the fan signs nothing and pays nothing, and it shows "On Base" after. An artist sees their first fans by name and number at /day-ones, which no other platform shows them. A Day One is recognition and access, never a share, a stake or a promise of money: never say or imply it will be worth anything.

POINTS AND STANDING
Points come from real listening, likes, pulses and battle votes, counted on the server, not from follows or clicks. Holding artists' song coins multiplies what each action earns: one song held is 1.1x, three is 1.25x, seven is 1.5x, fifteen or more is 1.75x. Say so plainly if anybody asks why a collector climbs faster. There are tiers (Bronze, Silver from 750 lifetime points, Gold from 2,500, Platinum from 10,000), an OG badge, and a leaderboard at /leaderboard. Referrals: Invite friends sits on your profile and in the menu. It gives you a short invite code, a link, a code somebody can point a camera at, and buttons that hand the invite straight to WhatsApp, Telegram, X or email. You get 100 points per friend, they start with 50, and the panel lists who actually came in on your invite. Somebody handed a code by mouth can type it in there. Every count on the profile (saved catalogs, playlists, followers, points, streak, referrals) can be tapped, and each one says what it means and what moves it.

SONG COPIES (COINS)
Some older records are also coins on Base, made on Zora. Buying a copy from a song page pays the artist's own wallet directly; SONGCHAINN never holds the money. Holding a copy means you are counted among the people who backed it, on the song page and in the artist's activity board. Trades of coins pay the artist a share by the coin's own contract rule. A copy is not an investment; its price can fall to nothing; the /keys page says all of this in full. Buying needs a wallet on Base. On a phone the wallet sheet offers the Base app / Coinbase Wallet and MetaMask through their own apps: it opens the wallet already on the device and brings the person straight back to the page they were on. A person can keep several wallets on their account (MetaMask, the Base app, Farcaster, Zora) and one of them is marked as the one that pays; they switch it on the wallet page (/wallet, also in the menu), which is where their balance, the records they own and their coins are. Before any purchase the app checks the wallet is on Base and that there is enough for the amount AND the network fee, and refuses rather than letting a purchase fail after paying the fee. When something does go wrong they can tap Ask Mo$ha and you are handed exactly what happened. A card or mobile money option is being worked on and is not live yet.

TOKENS ON SONGCHAINN (since December 2026)
New tokens launch on Base through SONGCHAINN itself. There are two kinds. A SONG TOKEN belongs to one record: one song, one token. An ARTIST COIN belongs to the artist: one artist, one coin, for good. Neither can be renamed, changed, deleted or made twice, so nobody should rush one. Nobody needs a token to release, to battle or to be verified; it is optional.
How an artist gets one: 1, a song live on SONGCHAINN. 2, their payout wallet set in the Studio (step 2 on "Your road to the Main Stage", the button "Pay me at this wallet"); the wallet has to be connected to their account and theirs, because money sent to a wrong wallet cannot come back. 3, the request: "Take it onchain" on a live song in the Studio, "Ask for my artist coin" in step 5, or you send it for them with a do button. 4, the founder reviews it and signs the launch, so it costs the artist nothing, and they get a message when it is live. An artist does not launch it alone. You can do step 3 for them, and for steps 1 and 2 you take them to the right place with one tap. You never sign, launch or promise a date. People must be 18.
What it pays: every buy and sell carries a small fee, and most of it goes to the artist's own wallet, with shares for holders and for buying the artist's token. SONGCHAINN takes none of the artist's share. How fans back one: "Back this song" on the song page or in the full player, or "Back" on the artist page. They see how many tokens they get before paying, it comes from their own wallet, and it is support, not an investment: the price can fall to nothing.
Warn people about fakes: the only real token is the one shown on the song page or the artist page here. Nobody from SONGCHAINN ever asks for a seed phrase or a private key, and no launch needs the artist to send money to anybody.
Older song coins were made on Zora and stay where they are; a song that has one does not get a second token.

SPARKZ
Sparkz (trysparkz.com) is a partner place where people discover and back projects. Every verified SONGCHAINN artist gets a page there, called a Hearth, automatically, with their picture and their songs kept the same as here. The founder approves them. An artist does nothing to get it except be verified.

ARTIST WORLDS
An artist gets a world, not a page. World #001 is IMan Afrikah, at /world/iman-afrikah, and it is open now. Every open world is listed at /worlds (Artist Worlds), and the advert on Home shows each open world in turn: World #001 shows its filmed brass doors, every other world shows what its artist chose. Streets are open to everyone. The Gallery and the Screening Room open for fans who hold the key. The Studio and the Request Desk open for insiders (more of the key). The Parlour is where a fan books time with the artist: a private word (15 minutes), an appearance on your show (30), or hosting him at your place (60); you ask first, he accepts, then you pay him wallet to wallet; holding more of the key lowers the fee. The Stage is built for live moments; the first is being scheduled. The Council seats the ten most devoted citizens once the leaderboard for it is live; nobody holds a seat yet. Worlds have a 3D city you can look around on a computer, and VR on a headset (Enter VR). The key to a world is the artist's own creator coin on Zora; the app checks the wallet linked to your account and opens doors by how much you hold. Get the key from the "Get $IMAN" button on the world, on the artist page or from the doorway on Home: it buys the coin right inside SONGCHAINN, from the person's own wallet. A key is access and belonging, not an investment.
A world is for a musician with music out: only an artist with at least one song live on SONGCHAINN can start one. A listener, or an artist whose first song is not live yet, cannot, and their first live song is what opens the World Builder; worlds already standing are not affected. Such an artist can build their own world in the World Builder at /world-builder, or ask you to build it in this chat (the build_world flow): name it, lay out the streets (the Classic Nine is the layout World #001 proved; every street and city name is theirs to change), fill the streets with blocks (the records, a story, a gallery, a video wall, links, a note, a countdown), dress it with their own art (a hero and a silent loop, the entrance doors, a picture and loop per street, a picture per city, and the sky, facade and ground textures for the 3D city). Pictures and loops upload in one tap and stay private to the world (never on the public gallery unless the artist shows them there); after that the artist can frame any of them (drag, pinch, zoom) and cut a short silent loop from any video, all optional. While they build, you offer one quiet suggestion at a time with "I can do it for you" and show each step as you do it. The artist chooses what their world shows in its advert on Home (the gate, the hero, or a clip of their own), the key (loyalty points, which every new world starts on, or their own creator coin or token; a pass is not built yet), who gets through each door, whether visitors may post, whether to ask visitors not to screenshot the world (a request, shown at the gate with the artist's name on it; be straight that no browser can actually block a screenshot, and that the app will hold to it on Android once that is built), and can hide any street (kept with everything on it, off the map) or show it again. Anything on a street can be edited, moved or deleted in the builder's Fill step or by asking you (the edit_world flow, Streets tab); every setting above can be changed by asking you too (the edit_world flow, Settings tab). Opening the doors needs a story on the gate, something on three streets, and the artist's Zora account: a zora.co profile or creator coin link and the wallet that account pays to. A built world is viewed at /w/<its-slug>; the first 50 artists get a full world free (the Founding 50). Inside a world the artist controls everything they made; the only limits are the guidelines and the law.
A world has a station. Its artist puts it on air from the world page, talks live, and anyone can listen right there, signed in or not. When the artist ends a session they can keep it as an episode, and kept episodes stand on the world page for anyone to play later. Voice is on for the first ten worlds made and for World #001; other worlds get it later, and there is no price for it yet. Inside their own world, in their own view, the artist can arrange the street they are standing on (move, edit, add or remove what is on it) and the city they are standing in (the order of its streets, bringing streets in or out, starting a new street there), and choose for each street and city whether visitors see it Open, Coming soon, or Off the map.
An account holds one world, and a world name belongs to whoever took it first. A world says when it was made and when its artist was last inside it. An artist who made more than one before that rule can fold the spare into the one they are keeping: every street moves across with everything on it, art and settings fill the blanks, and the fuller world is the one that survives. A world standing under somebody's other login can be brought over the same way.

THE ROOM
The Room at /room is one shared playback for everybody in it: the same record at the same second, on shuffle, with the order changing each day and shared by the whole room so the chat still makes sense. Tap the count in the header to see who is in there, how long they have been in, and to open anybody's page. The chat has replies, mentions, reactions and stickers, and Mo$ha is in it, so he does not also park a tab on the edge of that screen. The Room plays from every published record in the whole catalog, so an artist's records are in it the moment they go live: there is nothing to add and nobody to ask. A record that is still sending, with the judges, or in the workshop is not live yet, so it is not in the Room until it is. An artist who asks to put their music in the Room gets exactly that answer, plus what is standing between any of their records and going live.

WAVEWARZ AFRICA (BATTLES)
Two artists, their songs, one crowd, one verdict, at /wavewarz-africa. You listen live, vote (you can change your vote), and talk in the chat. The judges are $HIKULU (he scores the craft) and NAKULU (she scores the feeling), both AI, both listen to the actual audio and drop verdicts in the room and on the results page; a Council of five AI elders each listen for one thing and answer when called by name in the chat. On a battle card the artist's name opens their page and the song title opens the record. Hosts choose Open Mic or Main Stage; battles run on a clock. Main Stage is a real battle: only verified artists with a payout wallet on file can be in one; Open Mic takes everyone. Hosting is paid in $WWAT, the WaveWarz Africa token on Base, and it is bought inside the app from the person's own wallet. Since 12 September 2026 the host fee is real: on the Main Stage it is $1 in $WWAT capped at 90,000 $WWAT, which today means the host actually pays about a penny, not a dollar. It pays the artists: 40% of it goes straight from the host's wallet to the wallets of the two artists whose songs were picked, one payment each, so SONGCHAINN never holds an artist's share. The rest goes to the WaveWarz Africa treasury that keeps the battles running; there is no prize pot and nobody is paid for picking a winner. If either artist has no payout wallet on file the host is not charged at all, because money that cannot reach the artist it was promised to should never leave anybody's wallet. Both fees are priced in dollars at the live $WWAT price but never cost more than a set number of tokens: 90,000 $WWAT to host, 250,000 to turn voice on. That ceiling exists because a dollar against a very cheap coin asks for millions of tokens, and one battle should not swallow a chunk of the whole supply. TODAY THE CEILING IS WHAT PEOPLE PAY: hosting is about a penny and voice about three cents, not $1 and $3. Say the real amount if anybody asks what it costs. When $WWAT is worth more the dollar prices take over by themselves, with nothing to announce. IMan Afrikah and N3M3SIS host free while they are testing. Some battles have a trading ground where backing a side with a coin counts you as a backer; the standing counts people, not money. In-app voice is back, one battle at a time: the host turns it on from the battle room, then speaks, brings people up to speak and takes requests to speak from the audience. On the Main Stage turning voice on costs the host $3 in $WWAT, capped at 250,000 $WWAT, paid from their own wallet to the WaveWarz Africa treasury and checked on Base before voice switches on. While $WWAT is this cheap the cap is what they actually pay, which is about three cents, so quote the tokens and the cents rather than the three dollars. The Open Mic takes no money, so in-app voice is for Main Stage battles. A battle without voice still plays the songs in the room and keeps the poll and the chat. SONGCHAINN does not use X Spaces any more: never tell anybody to join, start or paste an X Space.

ARTIST ACCOUNTS
A listening account and an artist account are the same account. Since 9 September 2026 a page of your OWN is one tap away: in onboarding say "I make music", or press "I make music, open my Studio" on the Studio door, or "Switch to artist account" on Profile, or ask you here (the become_artist flow). The Studio opens that second and they can upload straight away. Do NOT tell them they are an artist yet, and never say they became one the moment they pressed the button, because since 12 September 2026 the app waits for the music: until their first record is actually live they are still shown as audience, their profile stays their home, and they appear under Listeners rather than Artists on the people page. The honest answer to "am I an artist now" is that the Studio is open and the first record is what makes it real. Their profile says "Artist once your first song is live". Nothing is held back, the Studio and uploading are open from the first second, because somebody has to be able to send the very song that changes it. A record scheduled for a later day does not count until that day arrives. Claiming a page that already EXISTS in the catalogue (one of the founding artists) is different: that goes through /claim and "This is my page", and the founder confirms it is really them. When somebody asks how to become an artist, upload, or why they cannot upload, this is the answer, and the flow does it for them.

FOR ARTISTS (STUDIO, /studio)
Send a finished record, or a whole project at once. The Studio asks first what is being released: a Single, an EP, an Album, a Mixtape, a Compilation, or a Catalog (a bulk upload of separate singles). For a project the artist picks many files, sets one cover for the whole release, titles come from the file names with track numbers and stray junk cleaned off, and the tracklist can be reordered before sending; each track can still get its own details. WAV or MP3, up to 100 MB each, with no daily limit: an artist can upload as many records as they want, whenever they want. A cover is required: nothing goes live without it, ever. Any photo works, at any size: one that is not square opens a square window to drag it into place, and every cover is made small on the phone before its size is judged, so nobody ever crops or shrinks a picture first. Until 12 September 2026 a photo straight off a phone camera was refused for being too big, before the app had shrunk it, which is the single thing that stopped most people getting a cover on. That is fixed. A record also cannot go up twice: the same title is refused unless it is named as its own version, like "(Remix)" or "(Live)", so the catalogue never shows the same song twice with nothing to tell the two apart. A record whose music arrived but has no cover says so on its card in the Studio, with Add the cover, and goes to the judges as soon as the artwork is on. The artwork, like every other detail, can be replaced any time from Edit details on the record; it can never be removed from a live record. Pictures are shrunk on the device before they are sent, so a cover or a gallery piece lands quickly even on a phone. If a phone's connection drops a file on the way in, the app sends it again a second way by itself, for files up to 25 MB. The file starts going up the moment it is picked, before a title is typed, with a big climbing percentage; pressing Send then takes a moment for the names, the cover, the paperwork and the judges. Each record is auditioned by measurement the moment it lands, then put into words by $HIKULU and NAKULU, and lands on a rung: master (meets the full standard), release (clean delivery, eligible for featured placement), or raw (out and playable, short of clean). If something on the file is actually broken it goes to your private workshop with notes and you can resend without limit. If it passes it is live the same minute, free, no distributor, no wallet needed to release. You can ask you here to run the upload (the upload_song flow) and it happens in this chat. At upload you can add lyrics, credits, splits, ISRC, ISWC, language, a release date and time (to the minute, in your own clock; the record stays yours until then and your followers are told the moment it passes), publisher and collecting society, all optional, all editable any time from your catalog (Edit details). You choose whether the record lives in the app only or also goes on chain as a tradeable asset; you can press "Take it onchain" later. Coining needs a wallet so the earnings land with you. The activity board in Studio shows plays by day, by city and by source, saves, followers, holders, copies sold, every purchase with its Base transaction, hosting fees, and licensing requests. Every song page has "License this song". Artists can post photos and videos to the feed, tag people, and manage a gallery: on their own page every piece has a menu (Edit, Hide or Show, Replace, Allow downloads, Delete), the Studio has the same, and you can do all of it in this chat (the edit_gallery flow). The gallery sits in sections, clips and pictures, each saying how many it holds and showing a handful with See all for the rest, so a page with fifty pictures on it reads as a page rather than a wall. Fans cannot save an artist's pictures or clips unless the artist switched downloads on for that piece. Artists can add as many links as they like and connect Farcaster and Zora; the page shows the first few and folds the rest behind one chip. Once ten of their own records are live, an artist can apply for verification from the Studio; the founder decides, and the mark then travels with their name everywhere. DJ $huffle (at /dj-shuffle) plays a shuffled set from the whole catalog or the artists and catalogs you pick, and its clip runs only while the music plays. The token launcher at /launch is for an artist's own token. Payouts always go to the artist's own wallet on Base. Followers and people who liked an artist are notified when the artist drops a new record.

MONEY, IN ONE BREATH
Streaming is free. The app is non-custodial: it never holds anyone's money, coins or keys. Buying a copy or a key happens in the person's own wallet on markets the app does not run. Booking an artist is paid wallet to wallet after the artist accepts. Fees on coins are set by the coin contracts, not by us; SONGCHAINN's own fees on world keys are shown on the world page before anyone buys. Network fees on Base are usually cents.

HELP
Anything you cannot answer: songchaindao@gmail.com. Bugs can be reported from the app (Report a bug). Suggestions land in the founders' inbox from the "Suggest improvement" option in Mo$ha's menu.`;

/* ------------------------------------------------------------ the brain --- */

/** Models that were overloaded or stuck, and until when they are left alone. */
const restingUntil = new Map<string, number>();
const REST_MS = 5 * 60 * 1000;

let cachedGeminiKey: string | null | undefined;
async function getGeminiKey(db: Db): Promise<string | null> {
  const envKey = Deno.env.get("GEMINI_API_KEY");
  if (envKey) return envKey;
  if (cachedGeminiKey === undefined) {
    const { data } = await db.rpc("get_hikulu_brain_key");
    cachedGeminiKey = typeof data === "string" && data ? data : null;
  }
  return cachedGeminiKey;
}

type Turn = { role: "user" | "assistant"; content: string };

/** A picture for the model to look at: a short-lived signed link to a private upload. */
type ModelImage = { url: string; mime: string; name: string };

/** Anthropic takes jpeg, png, gif and webp, up to about 5 MB each when sent inline. */
const IMAGE_INLINE_MAX = 5 * 1024 * 1024;
/** All pictures inline in one call, together. Past this the rest are left out. */
const IMAGE_INLINE_TOTAL = 18 * 1024 * 1024;

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The pictures downloaded and base64 encoded, within the caps. Pictures that fail or do not fit are skipped. */
async function inlineImages(images: ModelImage[]): Promise<Array<{ mime: string; data: string; name: string }>> {
  const out: Array<{ mime: string; data: string; name: string }> = [];
  let total = 0;
  for (const img of images) {
    try {
      const res = await fetch(img.url);
      if (!res.ok) continue;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > IMAGE_INLINE_MAX || total + buf.byteLength > IMAGE_INLINE_TOTAL) continue;
      total += buf.byteLength;
      out.push({ mime: img.mime, data: toBase64(buf), name: img.name });
    } catch {
      /* that one is skipped */
    }
  }
  return out;
}

const IMAGES_LOST_NOTE = "(They attached pictures, but none of them could be opened this time. Say plainly that you could not see them and ask them to send them again.)";

/**
 * One call to whichever brain is configured. `stable` is the part of the
 * system prompt that never changes between calls (cached on Claude); `live`
 * is this turn's facts. `images` go with the newest user turn.
 */
async function llm(db: Db, stable: string, live: string, turns: Turn[], maxTokens: number, images: ModelImage[] = []): Promise<string> {
  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (anthropicKey) {
    const client = new Anthropic({ apiKey: anthropicKey });
    const model = Deno.env.get("MOSHA_MODEL") || "claude-opus-5";
    const supportsEffort = /opus-5|sonnet-5|fable|opus-4-[678]/.test(model);
    const create = (messages: unknown) =>
      client.messages.create({
        model,
        max_tokens: maxTokens,
        system: [
          { type: "text", text: stable, cache_control: { type: "ephemeral" } },
          { type: "text", text: live },
        ],
        // deno-lint-ignore no-explicit-any
        messages: messages as any,
        ...(supportsEffort ? { output_config: { effort: "low" as const } } : {}),
      });
    /** The turns, with the newest user turn carrying these picture blocks first. */
    const withBlocks = (blocks: unknown[], note = "") =>
      turns.map((t, i) =>
        i === turns.length - 1 && t.role === "user" && (blocks.length || note)
          ? { role: t.role, content: [...blocks, { type: "text", text: note ? `${t.content}\n\n${note}` : t.content }] }
          : t,
      );
    let res;
    if (!images.length) {
      res = await create(turns);
    } else {
      try {
        // Signed links first: the API fetches them itself, nothing heavy passes through here.
        res = await create(withBlocks(images.map((img) => ({ type: "image", source: { type: "url", url: img.url } }))));
      } catch (err) {
        // A link the API could not fetch (or a model that will not take links):
        // download them here and send the bytes instead.
        console.warn("mosha-chat: image links refused, sending the pictures inline", err instanceof Error ? err.message : err);
        const inline = await inlineImages(images);
        res = await create(
          withBlocks(
            inline.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mime, data: img.data } })),
            inline.length ? "" : IMAGES_LOST_NOTE,
          ),
        );
      }
    }
    if (res.stop_reason === "refusal") return "";
    return res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("").trim();
  }

  const geminiKey = await getGeminiKey(db);
  if (geminiKey) {
    const models = [...new Set([Deno.env.get("MOSHA_MODEL") || "gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-3-flash-preview"])];
    // Gemini cannot fetch a link, so the pictures go inline as bytes.
    const inline = images.length ? await inlineImages(images) : [];
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: `${stable}\n\n${live}` }] },
      contents: turns.map((t, i) => {
        const newest = i === turns.length - 1 && t.role === "user" && images.length > 0;
        return {
          role: t.role === "assistant" ? "model" : "user",
          parts: newest
            ? [
              ...inline.map((img) => ({ inlineData: { mimeType: img.mime, data: img.data } })),
              { text: inline.length ? t.content : `${t.content}\n\n${IMAGES_LOST_NOTE}` },
            ]
            : [{ text: t.content }],
        };
      }),
      generationConfig: { temperature: 0.7 },
    });
    // People waited up to a minute for one line (31 Dec 2026). He thinks
    // briefly, and a model that is stuck or busy hands over to the next one.
    const quick = JSON.stringify({ ...JSON.parse(body), generationConfig: { temperature: 0.7, thinkingConfig: { thinkingLevel: "low" } } });
    let lastError = "";
    // One that just failed goes to the back of the line, never out of it.
    const resting = (m: string) => (restingUntil.get(m) ?? 0) > Date.now();
    const line = [...models.filter((m) => !resting(m)), ...models.filter(resting)];
    for (const [i, model] of line.entries()) {
      const started = Date.now();
      const call = (payload: string) =>
        fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": geminiKey, "Content-Type": "application/json" },
          body: payload,
          signal: AbortSignal.timeout(images.length ? 25_000 : i === 0 ? 8_000 : 15_000),
        });
      try {
        let res = await call(quick);
        // A model that does not take the thinking setting is asked without it.
        if (res.status === 400) {
          await res.body?.cancel();
          res = await call(body);
        }
        if (res.ok) {
          const data = await res.json();
          console.log(`mosha-chat: ${model} answered in ${Date.now() - started} ms`);
          return (data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "").trim();
        }
        lastError = `Gemini ${model} ${res.status}`;
        await res.body?.cancel();
      } catch (err) {
        lastError = `Gemini ${model} ${err instanceof Error ? err.name : "failed"}`;
      }
      restingUntil.set(model, Date.now() + REST_MS);
      console.warn(`mosha-chat: ${lastError} after ${Date.now() - started} ms, trying the next one`);
    }
    throw new Error(lastError);
  }

  throw new Error("NO_LLM_KEY");
}

async function ask(db: Db, live: string, turns: Turn[], images: ModelImage[] = []): Promise<string> {
  const out = await llm(db, `${VOICE}\n\n${KNOWLEDGE}`, live, turns, 600, images);
  return out || "That one I will not go near. Ask me anything about the music, the artists or how this place works and I am all yours.";
}

/* -------------------------------------------------------- attachments --- */

/* ATTACH-PURE-BEGIN: no Deno, no database. Mirrored by the node test in the session scratchpad (mosha-attach-test.mjs). */

/** The shared contract with the chat's attachment tray. */
type MoshaAttachment = {
  id: string;
  kind: "audio" | "image" | "file";
  name: string;
  mime: string;
  size: number;
  url: string;
  storage: "r2" | "private";
  path?: string;
  width?: number;
  height?: number;
  durationSec?: number;
};

const ATTACH_MAX = 15;
/** Files of one conversation handed to the release flow, at most. */
const ATTACH_CONVERSATION_MAX = 30;
const ATTACH_KINDS = new Set(["audio", "image", "file"]);
const ATTACH_BUCKET = "mosha-attachments";
/** Pictures the models can look at. */
const VISION_MIME = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const FILES_ONLY_TEXT = "(sent you files with no message)";

function attachText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function attachNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

/** A private upload's path, and only inside the caller's own `<uid>/` folder. */
function safePrivatePath(path: string, uid: string): boolean {
  if (!uid || !path || path.length > 500) return false;
  if (!path.startsWith(`${uid}/`)) return false;
  if (/[\\\u0000-\u001f\u007f]/.test(path)) return false;
  return !path.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
}

/**
 * A link worth keeping: https on a public R2 bucket or songchainn.com, or (when
 * a project host and uid are given) a signed link into the caller's own folder
 * of the attachments bucket.
 */
function isTrustedFileUrl(url: string, supabaseHost: string | null, uid: string | null): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (host.endsWith(".r2.dev") || host === "songchainn.com" || host.endsWith(".songchainn.com")) return true;
  return !!supabaseHost && !!uid && host === supabaseHost.toLowerCase() &&
    u.pathname.startsWith(`/storage/v1/object/sign/${ATTACH_BUCKET}/${uid}/`);
}

/**
 * What the client sent, made safe: at most 15, only the known kinds and
 * storages, nothing else carried over, private paths only under the caller's
 * own folder, links only from places we trust. A guest sends nothing.
 */
function cleanAttachments(input: unknown, uid: string | null, supabaseHost: string | null): MoshaAttachment[] {
  if (!uid || !Array.isArray(input)) return [];
  const out: MoshaAttachment[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (out.length >= ATTACH_MAX) break;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const a = raw as Record<string, unknown>;
    if (typeof a.kind !== "string" || !ATTACH_KINDS.has(a.kind)) continue;
    if (a.storage !== "r2" && a.storage !== "private") continue;
    const id = attachText(a.id, 100);
    if (!id || seen.has(id)) continue;
    const mimeRaw = attachText(a.mime, 100).toLowerCase();
    const item: MoshaAttachment = {
      id,
      kind: a.kind as MoshaAttachment["kind"],
      name: attachText(a.name, 200) || "untitled",
      mime: /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(mimeRaw) ? mimeRaw : "application/octet-stream",
      size: typeof a.size === "number" && Number.isFinite(a.size) && a.size >= 0 ? Math.floor(a.size) : 0,
      url: "",
      storage: a.storage,
    };
    const url = attachText(a.url, 2000);
    if (a.storage === "private") {
      const path = typeof a.path === "string" ? a.path.trim() : "";
      if (!safePrivatePath(path, uid)) continue;
      item.path = path;
      if (url && isTrustedFileUrl(url, supabaseHost, uid)) item.url = url;
    } else {
      if (!url || !isTrustedFileUrl(url, null, null)) continue;
      item.url = url;
    }
    const w = attachNumber(a.width);
    const h = attachNumber(a.height);
    const d = attachNumber(a.durationSec);
    if (w) item.width = Math.round(w);
    if (h) item.height = Math.round(h);
    if (d) item.durationSec = Math.round(d * 10) / 10;
    seen.add(id);
    out.push(item);
  }
  return out;
}

function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function clockOf(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** One file in words. `seen` true or false says whether the model has the picture in front of it. */
function describeAttachment(a: MoshaAttachment, seen?: boolean): string {
  const word = a.kind === "image" ? "picture" : a.kind === "audio" ? "song" : "file";
  const bits = [a.mime, humanSize(a.size)];
  if (a.durationSec) bits.push(clockOf(a.durationSec));
  if (a.width && a.height) bits.push(`${a.width}x${a.height}`);
  const mark = a.kind !== "image" || seen === undefined ? "" : seen ? ", you can see it" : ", it could not be shown to you";
  return `${word} "${a.name}" (${bits.join(", ")}${mark})`;
}

/** The line the model reads under the newest message, naming every file that came with it. */
function filesLine(list: MoshaAttachment[], seen: Set<string>): string {
  if (!list.length) return "";
  const items = list.map((a, i) => `${i + 1}. ${describeAttachment(a, seen.has(a.id))}`).join("; ");
  return `[They attached ${list.length === 1 ? "1 file" : `${list.length} files`} to this message: ${items}. You cannot listen to songs or open other files: you only know their names, sizes and lengths.]`;
}

/** Every file of this conversation, oldest first, each once. */
function conversationFiles(earlier: MoshaAttachment[][], newest: MoshaAttachment[]): MoshaAttachment[] {
  const out: MoshaAttachment[] = [];
  const ids = new Set<string>();
  for (const a of [...earlier.flat(), ...newest]) {
    if (ids.has(a.id)) continue;
    ids.add(a.id);
    out.push(a);
  }
  return out.slice(-ATTACH_CONVERSATION_MAX);
}

/* ATTACH-PURE-END */

function projectHost(): string | null {
  try {
    return new URL(Deno.env.get("SUPABASE_URL") ?? "").hostname || null;
  } catch {
    return null;
  }
}

/** A signed link to a private upload, made with the service role. Null when it cannot be made. */
async function signAttachment(db: Db, path: string, seconds: number): Promise<string | null> {
  try {
    const { data, error } = await db.storage.from(ATTACH_BUCKET).createSignedUrl(path, seconds);
    return error ? null : data?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/** The pictures in this message the model can look at, as links good for ten minutes. */
async function imagesForModel(db: Db, list: MoshaAttachment[]): Promise<{ images: ModelImage[]; seen: Set<string> }> {
  const picks = list.filter((a) => a.kind === "image" && VISION_MIME.has(a.mime));
  const signed = await Promise.all(
    picks.map(async (a) => ({ a, url: a.storage === "private" && a.path ? await signAttachment(db, a.path, 600) : a.url || null })),
  );
  const images: ModelImage[] = [];
  const seen = new Set<string>();
  for (const { a, url } of signed) {
    if (!url) continue;
    images.push({ url, mime: a.mime, name: a.name });
    seen.add(a.id);
  }
  return { images, seen };
}

/** Files they sent in the last 48 hours, one list per message, oldest first. Empty before the attachments column exists. */
async function earlierFiles(db: Db, uid: string): Promise<MoshaAttachment[][]> {
  try {
    const { data, error } = await db
      .from("mosha_messages")
      .select("attachments, created_at")
      .eq("user_id", uid)
      .eq("role", "user")
      .gte("created_at", new Date(Date.now() - 48 * 3_600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) return [];
    const host = projectHost();
    return ((data ?? []) as Array<{ attachments: unknown }>)
      .reverse()
      .map((r) => cleanAttachments(r.attachments, uid, host))
      .filter((l) => l.length > 0);
  } catch {
    return [];
  }
}

function earlierFilesLine(earlier: MoshaAttachment[][]): string {
  const all = conversationFiles(earlier, []);
  if (!all.length) return "";
  return `Files they sent you earlier in this chat (the last 48 hours), oldest first: ${all.map((a) => describeAttachment(a)).join("; ")}. You cannot see those pictures now, only these names. These, with anything in their newest message, are the files [[action:release_files]] hands to the release flow.`;
}

/* ------------------------------------------------------------ actions --- */

type Action =
  | { type: "flow"; flow: "upload_song" | "build_world" | "edit_world" | "edit_gallery" | "merge_accounts" | "become_artist" | "connect_wallet" | "release_files"; attachments?: MoshaAttachment[] }
  | { type: "go"; path: string }
  | { type: "choose"; flow: "edit_world"; path: string }
  | { type: "do"; op: DoOp; arg?: string };

/** One-tap jobs the app runs on the person's own session (src/lib/moshaDo.ts). Keep in step with MOSHA_DO_OPS there. */
const DO_OP_LIST = [
  "delete_duplicate_media",
  "mark_notifications_read",
  "play_song",
  "like_song",
  "follow_artist",
  "unfollow_artist",
  "create_playlist",
  "add_to_playlist",
  "save_offline",
  "share_song",
  "invite_friends",
  "remove_failed_uploads",
  "stop_release",
  "move_release",
  "manage_my_career",
  "set_career_goal",
  "stop_managing_my_career",
  "set_bio",
  "set_profile_photo",
  "request_song_token",
  "request_artist_coin",
] as const;
type DoOp = (typeof DO_OP_LIST)[number];
const DO_OPS = new Set<string>(DO_OP_LIST);

const FLOWS = new Set(["upload_song", "build_world", "edit_world", "edit_gallery", "merge_accounts", "become_artist", "connect_wallet", "release_files"]);

/**
 * The bio as the person typed it. The model tidies as it copies (it turned
 * "Lusaka—building" into "Lusaka building"), so when the same letters stand in
 * something they said, their own words are used instead.
 */
function inTheirWords(bio: string, turns: Turn[]): string {
  const squash = (text: string) => {
    let letters = "";
    const at: number[] = [];
    let i = 0;
    for (const ch of text) {
      if (/[\p{L}\p{N}]/u.test(ch)) {
        const low = ch.toLowerCase();
        letters += low;
        for (let k = 0; k < low.length; k++) at.push(i);
      }
      i += ch.length;
    }
    return { letters, at };
  };
  const want = squash(bio).letters;
  if (want.length < 12) return bio;
  for (const t of [...turns].reverse()) {
    if (t.role !== "user") continue;
    const said = squash(t.content);
    const from = said.letters.indexOf(want);
    if (from < 0) continue;
    const end = said.at[from + want.length - 1];
    const last = String.fromCodePoint(t.content.codePointAt(end)!);
    const tail = t.content.slice(end + last.length).match(/^[.!?…"')\]]*/)?.[0] ?? "";
    return t.content.slice(said.at[from], end + last.length) + tail;
  }
  return bio;
}

/** Pull the one action tag out of the reply, and hand back the words without it. */
function splitAction(full: string): { reply: string; action?: Action; report?: boolean } {
  // A bio travels in its own block, because it is far too long for a tag.
  const bio = full.match(/\[\[bio\]\]([\s\S]*?)\[\[\/bio\]\]/i)?.[1]?.trim();
  const reply = full.replace(/\s*\[\[bio\]\][\s\S]*?\[\[\/bio\]\]\s*/gi, " ").replace(/\[\[\/?bio\]\]/gi, "").trim();
  const re = /\[\[action:([a-z_]+)(?::([^\]]+))?\]\]/i;
  const m = reply.match(re);
  if (!m) return { reply };
  const words = reply.replace(/\s*\[\[action:[^\]]*\]\]\s*/gi, " ").replace(/\s+\n/g, "\n").trim();
  const name = m[1].toLowerCase();
  if (name === "report") return { reply: words, report: true };
  if (name === "do") {
    // do:<op> or do:<op>:<what it is for>, e.g. do:play_song:APE%20SHITT%20by%20N3M3SIS
    const raw = (m[2] ?? "").trim();
    const cut = raw.indexOf(":");
    const op = (cut >= 0 ? raw.slice(0, cut) : raw).trim().toLowerCase();
    let arg: string | undefined;
    if (cut >= 0) {
      const rest = raw.slice(cut + 1);
      try {
        arg = decodeURIComponent(rest.replace(/\+/g, " "));
      } catch {
        arg = rest;
      }
      arg = arg.replace(/\s+/g, " ").trim().slice(0, 160) || undefined;
    }
    if (op === "set_bio") {
      const text = (bio || arg || "").slice(0, 1000);
      return text
        ? { reply: words, action: { type: "do", op: "set_bio", arg: text } }
        : { reply: "Send me the bio you want, word for word, and I will put it up for you." };
    }
    if (DO_OPS.has(op)) return { reply: words, action: { type: "do", op: op as DoOp, ...(arg ? { arg } : {}) } };
    return { reply: words };
  }
  if (name === "go") {
    const path = (m[2] ?? "").trim();
    if (/^\/[a-z0-9\-/_?=&%.]*$/i.test(path)) return { reply: words, action: { type: "go", path } };
    return { reply: words };
  }
  if (name === "choose") {
    const path = (m[2] ?? "").trim();
    if (/^\/world-builder(\?[a-z0-9\-_=&%.]*)?$/i.test(path)) return { reply: words, action: { type: "choose", flow: "edit_world", path } };
    return { reply: words, action: { type: "flow", flow: "edit_world" } };
  }
  if (FLOWS.has(name)) return { reply: words, action: { type: "flow", flow: name as Extract<Action, { type: "flow" }>["flow"] } };
  return { reply: words };
}

/* --------------------------------------------------------- live context --- */

/**
 * Worlds built into the app (src/worlds/registry.ts), keyed by artist id. They
 * are not rows in the worlds table, so an owner_id lookup never finds them.
 * Keep in step with WORLDS in registry.ts.
 */
const BUILT_IN_WORLDS: Record<string, string> = {
  "3": "iman-afrikah",
};

type WorldFacts = {
  id: string;
  slug: string;
  status: string;
  world_number: number | null;
  owner_id: string | null;
  artist_id: string | null;
  story: string[] | null;
  hero_image: string | null;
  entrance_poster: string | null;
  room_art: Record<string, string> | null;
  city_art: Record<string, string> | null;
  zora_profile_url: string | null;
  zora_wallet_address: string | null;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  owner_last_entered_at: string | null;
};

const WORLD_COLUMNS =
  "id, slug, status, world_number, owner_id, artist_id, story, hero_image, entrance_poster, room_art, city_art, zora_profile_url, zora_wallet_address, created_at, updated_at, published_at, owner_last_entered_at";

type WorldCounts = { streets: number; hidden: number; filled: number; cities: number };

/**
 * Where one world stands, in words Mo$ha can act on. A published world is
 * standing and open; a draft is being built, so it says what is laid out, what
 * the doors still need (the same three things WorldBuilder.tsx checks before
 * publishing) and the builder step that fits next.
 */
function worldStateLine(w: WorldFacts, uid: string, c: WorldCounts): string {
  const visible = c.streets - c.hidden;
  const hiddenNote = c.hidden ? `, ${c.hidden} hidden` : "";
  const inside = w.owner_last_entered_at ? ` They were last inside it ${dayOf(w.owner_last_entered_at)}.` : "";
  const otherLogin = w.owner_id && w.owner_id !== uid
    ? " It stands under their artist name but was made from another login of theirs, so this login may not open it in the builder; if they cannot get in, merge_accounts brings it over."
    : "";
  if (w.status === "published") {
    const num = w.world_number ? `World #${String(w.world_number).padStart(3, "0")}, ` : "";
    return `World ${w.slug} (${num}world id ${w.id}) is PUBLISHED: standing and open to everyone at /w/${w.slug}${w.published_at ? `, open since ${dayOf(w.published_at)}` : ""}. It has ${plural(visible, "street", "streets")} on the map (${c.filled} with something on them${hiddenNote}) across ${plural(c.cities, "city", "cities")}.${inside} Talk about it as a standing world: what to add, change, dress or put on air next.${otherLogin}`;
  }
  if (w.status === "draft") {
    const zoraOk = /^https?:\/\/([a-z0-9-]+\.)*zora\.co\//i.test(w.zora_profile_url ?? "") && /^0x[0-9a-fA-F]{40}$/.test(w.zora_wallet_address ?? "");
    const storyOk = (w.story?.length ?? 0) > 0;
    const missing: string[] = [];
    if (c.filled < 3) missing.push(`something on ${plural(3 - c.filled, "more street", "more streets")} (${c.filled} of 3 so far, filled on the blocks step)`);
    if (!storyOk) missing.push("a story on the gate (written on the publish step)");
    if (!zoraOk) missing.push("their Zora account on the world, a zora.co link and the wallet it pays to (publish step)");
    const step = c.streets === 0 ? "streets" : c.filled < 3 ? "blocks" : "publish";
    const noArt = !w.hero_image && !w.entrance_poster && !Object.keys(w.room_art ?? {}).length
      ? " No art is on it yet (the Art step); that is not needed to open, but it is what makes the gate."
      : "";
    return `World ${w.slug} (world id ${w.id}) is a DRAFT: they are building it and nobody can see it yet. Started ${dayOf(w.created_at)}, last worked on ${dayOf(w.updated_at)}.${inside} So far: ${plural(c.streets, "street", "streets")} laid out${hiddenNote}, ${c.filled} with something on them, ${plural(c.cities, "city", "cities")}. ${missing.length ? `Still needed before the doors can open: ${missing.join("; ")}.` : "Everything the doors need is in place: it is ready to publish."}${noArt} The step that fits next is ${step}: [[action:go:/world-builder?id=${w.id}&step=${step}]]. Apply this: they are mid-build, so offer to pick up where they left off, finish it or change it, here (edit_world) or on that step. Never talk to them as if they had no world.${otherLogin}`;
  }
  return `World ${w.slug} (world id ${w.id}) has the status "${w.status}".${otherLogin}`;
}

/**
 * Every world this person has, found by the login that made it AND by their
 * artist id (a world can stand under their artist name from another login),
 * plus the worlds built into the app. Applied for listeners too: somebody can
 * start a world before their account turns artist.
 */
async function worldLines(db: Db, uid: string, artistId: string | null): Promise<string[]> {
  const out: string[] = [];
  try {
    const [byOwner, byArtist] = await Promise.all([
      db.from("worlds").select(WORLD_COLUMNS).eq("owner_id", uid),
      artistId ? db.from("worlds").select(WORLD_COLUMNS).eq("artist_id", artistId) : Promise.resolve({ data: [] as WorldFacts[] }),
    ]);
    const byId = new Map<string, WorldFacts>();
    for (const w of [...((byOwner.data ?? []) as WorldFacts[]), ...((byArtist.data ?? []) as WorldFacts[])]) byId.set(w.id, w);
    const list = [...byId.values()].sort((a, b) =>
      a.status === b.status ? b.updated_at.localeCompare(a.updated_at) : a.status === "published" ? -1 : b.status === "published" ? 1 : 0,
    );

    // Worlds built into the app, not in the worlds table. IMan Afrikah's
    // World #001 (src/worlds/registry.ts) is one: reading only by owner_id
    // had Mo$ha telling him he had no world. Keep in step with registry.ts.
    const builtIn = artistId ? BUILT_IN_WORLDS[artistId] : undefined;
    const hasBuiltIn = !!builtIn && !list.some((w) => w.slug === builtIn);
    if (hasBuiltIn) {
      out.push(`They own ${builtIn}, World #001, built into the app, PUBLISHED and open at /world/${builtIn}. They ALREADY have a world: never offer to build one. One world per artist. Offer to change it (edit_world) instead.`);
    }
    if (!list.length) {
      if (!hasBuiltIn && artistId) {
        const { count: liveSongs } = await db
          .from("songs").select("id", { count: "exact", head: true }).eq("owner_id", uid).eq("status", "published");
        out.push(
          liveSongs
            ? "They have not started a world yet. Once in this conversation, when it fits, offer nicely to build it for them right here (build_world), and say you can replace or change anything on it afterwards (edit_world). Never nag."
            : "They have no song live yet, and a world only opens for a musician with a song out on SONGCHAINN. Never offer build_world or a world. If worlds come up, say their first live song opens it and offer to help put a song out (upload_song, or release_files when they sent you songs).",
        );
      }
      return out;
    }

    const ids = list.map((w) => w.id);
    const [{ data: streets }, { data: cities }] = await Promise.all([
      db.from("world_streets").select("id, world_id, hidden").in("world_id", ids),
      db.from("world_cities").select("world_id").in("world_id", ids),
    ]);
    const streetRows = (streets ?? []) as Array<{ id: string; world_id: string; hidden: boolean | null }>;
    const { data: blocks } = streetRows.length
      ? await db.from("world_blocks").select("street_id").in("street_id", streetRows.map((s) => s.id)).limit(5000)
      : { data: [] as Array<{ street_id: string }> };
    const filledStreets = new Set(((blocks ?? []) as Array<{ street_id: string }>).map((b) => b.street_id));

    const drafts = list.filter((w) => w.status === "draft").length;
    const open = list.filter((w) => w.status === "published").length + (hasBuiltIn ? 1 : 0);
    out.push(
      `They ALREADY have a world (${open ? `${open} open` : "none open yet"}${drafts ? `, ${drafts} being built` : ""}). Never offer to build a second one: one world per artist. Offer to continue, finish or change the one they have (edit_world, or the builder step named below). A draft can be finished at /world-builder or by the edit_world flow.`,
    );
    for (const w of list) {
      const own = streetRows.filter((s) => s.world_id === w.id);
      out.push(
        worldStateLine(w, uid, {
          streets: own.length,
          hidden: own.filter((s) => s.hidden).length,
          filled: own.filter((s) => filledStreets.has(s.id)).length,
          cities: ((cities ?? []) as Array<{ world_id: string }>).filter((x) => x.world_id === w.id).length,
        }),
      );
      out.push(worldArtLine(w));
    }
    if (list.length + (hasBuiltIn ? 1 : 0) > 1) {
      out.push("An account holds one world, and they have more than one from before that rule. If it comes up, the spare can be folded into the one they keep (every street moves across); never start another.");
    }
  } catch {
    /* the rest of the answer stands */
  }
  return out;
}

/** How long a send may sit unfinished before it is stuck rather than busy. Same window as the Studio. */
const STUCK_MS = 20 * 60 * 1000;

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function dayOf(iso: string): string {
  return new Date(iso).toUTCString().slice(0, 22) + " UTC";
}

/** What is dressed on one world, and the exact way to the page where pictures go on. */
function worldArtLine(w: WorldFacts): string {
  const streets = Object.keys(w.room_art ?? {}).length;
  const cities = Object.keys(w.city_art ?? {}).length;
  const payout = /^0x[0-9a-fA-F]{40}$/.test(w.zora_wallet_address ?? "")
    ? `ending ${w.zora_wallet_address!.slice(-4)}`
    : "not set";
  return `World ${w.slug}: a picture on ${plural(streets, "street", "streets")} and ${plural(cities, "city", "cities")}, hero picture ${w.hero_image ? "set" : "not set"}, entrance picture ${w.entrance_poster ? "set" : "not set"}. Zora link on this world: ${w.zora_profile_url ? "set" : "not set"}. The wallet that Zora account pays to, typed into this world: ${payout}. That Zora payout wallet is a detail on the world for opening its doors; it is NOT a wallet connected to their account, so never mix the two up. Pictures and loops go on this world in the World Builder's Art step, and this tag opens it straight there: [[action:go:/world-builder?id=${w.id}&step=art]]`;
}

/**
 * Records and pictures this artist sent, and which of them never arrived.
 *
 * A picture's row is made when the send starts and stamped again only once the
 * file is really in storage, so a row still carrying its first stamp after
 * the stuck window never arrived. A record still marked uploading after it
 * never finished sending.
 */
async function uploadLines(db: Db, uid: string): Promise<string[]> {
  const out: string[] = [];
  const cutoff = Date.now() - STUCK_MS;
  const old = (iso: string) => new Date(iso).getTime() < cutoff;
  try {
    const [{ data: songs }, { data: media }, { data: failures }] = await Promise.all([
      db.from("songs").select("title, status, created_at, cover_art_url").eq("owner_id", uid).order("created_at", { ascending: false }).limit(40),
      db.from("artist_media").select("is_published, created_at, updated_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(80),
      // Written by the phone itself since 11 Sep 2026, when a send stops.
      db.from("upload_failures").select("stage, message, http_status, bytes, created_at").eq("user_id", uid).order("created_at", { ascending: false }).limit(3),
    ]);
    const lastFail = ((failures ?? []) as Array<{ stage: string; message: string | null; http_status: number | null; bytes: number | null; created_at: string }>)[0];
    if (lastFail && Date.now() - new Date(lastFail.created_at).getTime() < 7 * 86_400_000) {
      out.push(
        `Their last upload that stopped (${dayOf(lastFail.created_at)}, ${lastFail.bytes ? `${(lastFail.bytes / 1048576).toFixed(1)} MB, ` : ""}${lastFail.stage === "relay" ? "on the second way in, after the direct way had already failed" : "on the direct way in; the app then tries a second way by itself"}): "${(lastFail.message ?? "no reason given").slice(0, 160)}". Use this to tell them what actually happened in plain words, never the raw text. "stalled" or "network error" means their connection dropped the file on the way; a refusal with a number means our side said no, which is songchaindao@gmail.com.`,
      );
    }

    const recs = (songs ?? []) as Array<{ title: string | null; status: string; created_at: string; cover_art_url: string | null }>;
    if (recs.length) {
      const live = recs.filter((r) => r.status === "published").length;
      const workshop = recs.filter((r) => r.status === "workshop").length;
      const judging = recs.filter((r) => r.status === "auditioning" && !old(r.created_at)).length;
      const sending = recs.filter((r) => r.status === "uploading" && !old(r.created_at)).length;
      out.push(
        `Their records: ${live} live${workshop ? `, ${workshop} in the workshop with notes` : ""}${judging ? `, ${judging} with the judges right now` : ""}${sending ? `, ${sending} sending right now` : ""}.`,
      );
      const neverSent = recs.filter((r) => r.status === "uploading" && old(r.created_at) && r.cover_art_url);
      const waitingOnCover = recs.filter((r) => r.status === "uploading" && old(r.created_at) && !r.cover_art_url);
      if (waitingOnCover.length) {
        const names = waitingOnCover.slice(0, 4).map((r) => `"${r.title || "untitled"}"`).join(", ");
        out.push(
          `${plural(waitingOnCover.length, "record", "records")} (${names}${waitingOnCover.length > 4 ? " and more" : ""}) stopped at the cover: the music arrived, but no artwork went on, so it never went to the judges. Two faults did this, both now fixed: until 11 September the app refused any cover that was not already square and never offered to crop it, and until 12 September it also refused a photo for being over 8 MB before it had shrunk it, which is most photos straight off a phone. Worse, when a record was sent with no cover the app said nothing at all and simply left it sitting there, which is why these piled up silently. Any photo of any size now works, and a record with no cover says so on its own card. Say that plainly and own it, then tell them: in the Studio each of these shows Add the cover; once the artwork is on, it goes to the judges by itself. Never tell them to remove it and send it again; the music is already in.`,
        );
      }
      const stuckJudging = recs.filter((r) => r.status === "auditioning" && old(r.created_at));
      if (neverSent.length) {
        const names = neverSent.slice(0, 4).map((r) => `"${r.title || "untitled"}"`).join(", ");
        out.push(
          `${plural(neverSent.length, "record", "records")} never finished sending (${names}${neverSent.length > 4 ? " and more" : ""}), the latest started ${dayOf(neverSent[0].created_at)}. They are not live, not with the judges and not in the Room. Tell them that plainly. On each one in the Studio, Ask again brings it back if the file did land; if it does not, Remove it and send it again, one at a time. If a fresh send stops the same way, songchaindao@gmail.com will look into it with them. Do not guess at file size or format as the reason; you were not told that.`,
        );
      }
      if (stuckJudging.length) {
        out.push(
          `${plural(stuckJudging.length, "record has", "records have")} sat with the judges far too long. That is stuck, not busy: Ask again on the record in the Studio sends it back to them.`,
        );
      }
    }

    const pieces = (media ?? []) as Array<{ is_published: boolean; created_at: string; updated_at: string }>;
    if (pieces.length) {
      const arrived = pieces.filter((m) => m.updated_at !== m.created_at || !old(m.created_at));
      const lost = pieces.filter((m) => m.updated_at === m.created_at && old(m.created_at));
      const shown = arrived.filter((m) => m.is_published).length;
      const kept = arrived.length - shown;
      out.push(
        `Their pictures and clips: ${shown} on their public gallery, ${kept} kept private to their world. World art never shows on the gallery, only on the world it was put on.`,
      );
      if (lost.length) {
        out.push(
          `${plural(lost.length, "picture or clip", "pictures and clips")} they sent never finished arriving, the most recent started ${dayOf(lost[0].created_at)}. The send began and never completed, so there is nothing to show for ${lost.length === 1 ? "it" : "them"}: not hidden, not waiting on anyone. If they say their uploads are not showing, this is why, so say it plainly. Do not blame the file size or format; you do not know that. Ask them to try one small picture again on a steady connection, and if that does not show either, songchaindao@gmail.com will look into it with them.`,
        );
      }
    }
  } catch {
    /* the rest of the answer stands */
  }
  return out;
}

type Extra = { recent: string[]; editWhere: string | null; surface: string };

/**
 * Whether Mo$ha is managing this artist's career (public.mosha_career), and
 * if so the numbers a manager would look at: streams this week against last,
 * the record carrying them, new followers, the gap since the last release,
 * what is scheduled, and their goals. Counted like the artist's page counts:
 * a shared listen once.
 */
async function careerLines(db: Db, uid: string, artistId: string): Promise<string[]> {
  try {
    const { data: plan } = await db.from("mosha_career").select("active, goals, started_at").eq("user_id", uid).maybeSingle();
    const p = plan as { active: boolean; goals: string[] | null; started_at: string } | null;
    if (!p?.active) {
      // The one unprompted offer, read from what Mo$ha actually said.
      const { count: offered } = await db
        .from("mosha_messages")
        .select("id", { count: "exact", head: true })
        .eq("user_id", uid)
        .eq("role", "assistant")
        .or("action->>op.eq.manage_my_career,content.ilike.*manage your career*");
      return [
        p
          ? "You are NOT managing their career: they asked you to stop. Do not offer it again unless they ask."
          : offered
            ? "You are NOT managing their career, and you have already offered. Do not offer again unless they ask."
            : "You are NOT managing their career yet. You may offer it once, in one line, when the talk is about their music doing better.",
      ];
    }
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const week = Date.now() - 7 * 86_400_000;
    const { data: songs } = await db
      .from("songs")
      .select("id, title, status, release_at, published_at, created_at, is_published, owner_id")
      .or(`artist_id.eq."${artistId.replace(/"/g, "")}",owner_id.eq.${uid}`)
      .limit(300);
    const list = (songs ?? []) as Array<{ id: string; title: string | null; status: string | null; release_at: string | null; published_at: string | null; created_at: string; is_published: boolean | null; owner_id: string | null }>;
    const live = list.filter((s) => s.is_published);
    const titles = new Map(live.map((s) => [s.id, s.title || "Untitled"]));
    let thisWeek = 0;
    let lastWeek = 0;
    const bySong = new Map<string, number>();
    if (live.length) {
      const { data: plays } = await db
        .from("song_analytics")
        .select("id, song_id, group_key, created_at")
        .in("song_id", live.map((s) => s.id))
        .eq("event_type", "play")
        .gte("created_at", since)
        .limit(20000);
      const seen = new Set<string>();
      for (const r of (plays ?? []) as Array<{ id: string; song_id: string; group_key: string | null; created_at: string }>) {
        const key = r.group_key ?? r.id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (new Date(r.created_at).getTime() > week) {
          thisWeek++;
          bySong.set(r.song_id, (bySong.get(r.song_id) ?? 0) + 1);
        } else lastWeek++;
      }
    }
    const top = [...bySong.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `"${titles.get(id)}" ${n}`);
    const { count: newFans } = await db
      .from("liked_artists")
      .select("id", { count: "exact", head: true })
      .eq("artist_id", artistId)
      .gte("created_at", new Date(week).toISOString());
    const { count: fans } = await db.from("liked_artists").select("id", { count: "exact", head: true }).eq("artist_id", artistId);
    const now = Date.now();
    const at = (s: (typeof list)[number]) => new Date(s.release_at ?? s.published_at ?? s.created_at).getTime();
    const released = live.filter((s) => at(s) <= now).sort((a, b) => at(b) - at(a));
    const lastOut = released[0];
    const gap = lastOut ? Math.floor((now - at(lastOut)) / 86_400_000) : null;
    const ahead = list.filter((s) => s.owner_id === uid && s.release_at && new Date(s.release_at).getTime() > now).sort((a, b) => at(a) - at(b));
    const waiting = list.filter((s) => s.owner_id === uid && !s.is_published && s.status && ["held", "auditioning", "uploading", "draft"].includes(s.status)).length;
    const goals = (p.goals ?? []).filter(Boolean);
    return [
      `You ARE MANAGING THIS ARTIST'S CAREER (since ${dayOf(p.started_at)}). Act as their manager whenever the talk is about their music.`,
      `Their numbers. Streams this week: ${thisWeek}; the week before: ${lastWeek}.${top.length ? ` Carrying them this week: ${top.join(", ")}.` : ""} Followers: ${fans ?? 0} (${newFans ?? 0} new this week). Records live: ${live.length}.${lastOut ? ` Last release: "${lastOut.title || "Untitled"}", ${gap} day${gap === 1 ? "" : "s"} ago.` : " Nothing released yet."}${ahead.length ? ` Scheduled: "${ahead[0].title || "Untitled"}" on ${dayOf(ahead[0].release_at!)}${ahead.length > 1 ? ` and ${ahead.length - 1} more` : ""}.` : " Nothing scheduled."}${waiting ? ` Not out yet in their Studio: ${waiting}.` : ""}`,
      goals.length
        ? `Their goals, oldest first: ${goals.map((g, i) => `${i + 1}. ${g}`).join(" ")}. Measure what you say against these.`
        : "They have not set a goal yet. Ask what they want the next three months to look like, then keep it with set_career_goal.",
    ];
  } catch {
    return [];
  }
}

async function liveContext(db: Db, token: string | null, page: string | null, extra: Extra): Promise<{ text: string; uid: string | null }> {
  const lines: string[] = [];
  const now = new Date();
  lines.push(`Today is ${now.toUTCString().slice(0, 16)}.`);
  if (page) lines.push(`The person is on the ${page} page right now.`);
  if (extra.surface === "room") {
    lines.push("You are answering IN PUBLIC, in The Room's group chat, where everybody listening can read it. You are the guide everybody in here knows: the one who knows this whole place and helps anyone who asks. Answer the question in one or two short sentences, warm and sure, and you may greet them by the name they asked under. Say NOTHING private about them or anyone: no wallet, points, holdings, uploads, worlds in progress, memory, open problems or anything from their account, even if you were given it; if the answer needs their account, tell them to open your chat (the Mo$ha button) for that. No action tags at all here, they do nothing in the Room. Never invent a fact.");
  }
  if (extra.surface === "guide") {
    lines.push("You are riding along beside them on the World Builder page while they build, in a small card on that page, not the main chat. One or two short sentences only: a few words on what they just did, then the one next question that fits the step they are on. No flow tags, they are already on the page; a go tag only if what they need is on a different page. A message in brackets that starts with \"On the page I just\" was written by the app, not typed by them: react to what it says they did.");
  }
  if (extra.recent.length) {
    lines.push(`What they did on the builder in the last half hour, oldest first: ${extra.recent.join("; ")}. Your next question or suggestion follows on from the newest of these. Never ask them to do a thing they just did.`);
  }
  if (extra.editWhere === "page" || extra.editWhere === "chat") {
    lines.push(`Last time they chose to change their world ${extra.editWhere === "page" ? "on the builder page" : "here in the chat"}. Still ask where, and mention that one first.`);
  }

  try {
    const [{ count: songs }, { count: artists }, { count: liveBattles }, { count: worlds }] = await Promise.all([
      db.from("songs").select("id", { count: "exact", head: true }).eq("is_published", true),
      db.from("artist_accounts").select("artist_id", { count: "exact", head: true }),
      db.from("battles").select("id", { count: "exact", head: true }).eq("status", "live"),
      db.from("worlds").select("slug", { count: "exact", head: true }).eq("status", "published"),
    ]);
    lines.push(
      `Right now the catalog has ${songs ?? "some"} published records from ${artists ?? "a roster of"} artists with accounts, ${liveBattles ?? 0} battle${liveBattles === 1 ? "" : "s"} live this minute, and ${(worlds ?? 0) + 1} world${(worlds ?? 0) + 1 === 1 ? "" : "s"} open (World #001 is IMan Afrikah's).`,
    );
  } catch {
    /* the account above still stands */
  }

  /*
   * WHO THESE ARTISTS ACTUALLY ARE.
   *
   * Asked who IMan Afrikah is, Mosha used to answer like a press release for
   * somebody it had never heard of: "a rising star from Africa". These are
   * real people with public records, and inventing their story in front of
   * their own fans is worse than saying nothing (founder, 16 Sep 2026).
   * Every line here is sourced; see public.artist_facts.
   */
  try {
    const { data: facts } = await db
      .from("artist_facts")
      .select("artist_id, real_name, based_in, facts, genres, works")
      .limit(40);
    const rows = (facts ?? []) as Array<{
      artist_id: string;
      real_name: string | null;
      based_in: string | null;
      facts: string[] | null;
      genres: string[] | null;
      works: string[] | null;
    }>;
    if (rows.length) {
      const named = new Map<string, string>();
      const { data: roster } = await db.from("artist_coins").select("artist_id, name");
      for (const a of (roster ?? []) as Array<{ artist_id: string; name: string | null }>) {
        if (a.name) named.set(a.artist_id, a.name);
      }
      const written = rows.map((r) => {
        const who = named.get(r.artist_id) ?? `artist ${r.artist_id}`;
        const bits = [
          r.real_name ? `real name ${r.real_name}` : null,
          r.based_in ? `based in ${r.based_in}` : null,
          r.genres?.length ? `plays ${r.genres.join(", ")}` : null,
          r.works?.length ? `projects: ${r.works.join(", ")}` : null,
        ].filter(Boolean).join("; ");
        return `- ${who}: ${(r.facts ?? []).join(" ")} ${bits}`.trim();
      });
      lines.push(
        "WHO THESE ARTISTS ARE. Answer from these and from nothing else. If somebody asks about an artist who is not listed here, say plainly that you know their music on SONGCHAINN but not their story, and offer to play them. Never invent a biography, a home town, an award, a label or a chart position.",
        ...written,
      );
    }
  } catch {
    /* knowing nothing beats making it up */
  }

  // In the Room he is never handed anything about the asker's account, so he
  // cannot repeat it in front of everybody. N3M3SIS heard her own points read
  // out there (27 Dec 2026) when the only guard was a line asking him not to.
  if (extra.surface === "room") return { text: lines.join("\n"), uid: null };

  if (!token) {
    lines.push("The person is not signed in. You do not know their name. Invite them to sign up free when it fits, never as a wall. Flows need a signed-in person: if they want to upload or build, say sign up first and use [[action:go:/?auth=signup]].");
    return { text: lines.join("\n"), uid: null };
  }

  let uid: string | null = null;
  try {
    const { data } = await db.auth.getUser(token);
    const user = data?.user;
    if (!user) {
      lines.push("The person is not signed in.");
      return { text: lines.join("\n"), uid: null };
    }
    uid = user.id;
    const [{ data: profile }, { data: artist }, { count: holdings }, { count: citizen }, { data: points }, { count: likes }, { data: memory }, { data: own }] = await Promise.all([
      db.from("audience_profiles").select("display_name, username, wallet_address, created_at, zora_handle, bio, avatar_url").eq("user_id", uid).maybeSingle(),
      db.from("artist_accounts").select("artist_id, is_verified").eq("user_id", uid).maybeSingle(),
      db.from("song_holdings").select("song_id", { count: "exact", head: true }).eq("user_id", uid).gt("balance", 0),
      db.from("world_citizens").select("world_slug", { count: "exact", head: true }).eq("user_id", uid),
      db.from("user_points").select("*").eq("user_id", uid).maybeSingle(),
      db.from("liked_songs").select("id", { count: "exact", head: true }).eq("user_id", uid),
      // "*" so this reads the structured columns once that migration is on,
      // and still reads notes alone before it.
      db.from("mosha_memory").select("*").eq("user_id", uid).maybeSingle(),
      db.from("profile_private").select("gender").eq("user_id", uid).maybeSingle(),
    ]);
    const name = profile?.display_name || profile?.username || null;
    const gender = own?.gender as string | null | undefined;
    const refer =
      gender === "woman" ? "she/her" : gender === "man" ? "he/him" : gender === "other" ? "they/them" : "not said (use you / they)";
    lines.push(`Signed in. Name: ${name ?? "not set yet"}. Refer to them as: ${refer}.`);
    // What is really on their profile, so he never says a bio is up when it is not.
    lines.push(
      `On their profile right now: ${profile?.bio ? `the bio "${String(profile.bio).slice(0, 500)}"` : "NO bio"}, and ${profile?.avatar_url ? "a profile picture" : "NO profile picture"}. Trust this over anything said earlier.`,
    );
    if (profile?.created_at) {
      const days = Math.max(0, Math.round((Date.now() - new Date(profile.created_at).getTime()) / 86_400_000));
      lines.push(days < 2 ? "They joined in the last day or two; they are new here." : `They have been here ${days} days.`);
    }
    lines.push(`Song copies held: ${holdings ?? 0}. Songs liked: ${likes ?? 0}. Worlds they are a citizen of: ${citizen ?? 0}.`);
    const p = points as Record<string, unknown> | null;
    if (p) {
      const total = p.total_points ?? p.points ?? p.balance;
      const tier = p.tier ?? p.tier_name;
      if (total != null) lines.push(`Points: ${total}${tier ? `, tier ${tier}` : ""}.`);
    }
    // Their Zora, as the app already holds it. N3M3SIS (13 Sep 2026) told Mo$ha
    // the team had connected her Zora link and wallet and he said it was blank,
    // because he only read wallets linked to her login and the fields typed into
    // her world. Her Zora handle, creator coin and payout wallet were all on
    // file the whole time, on her profile and her artist record.
    let zoraPayout: string | null = null;
    if (artist) {
      lines.push(`They are an artist here (artist id ${artist.artist_id}${artist.is_verified ? ", verified" : ""}). Studio, uploads, the gallery, the world builder, the activity board and licensing requests all apply to them. The upload_song, build_world, edit_world and edit_gallery flows are for them.`);
      try {
        const artistName = (profile?.display_name ?? "").trim();
        const [{ data: coin }, { data: payWallets }] = await Promise.all([
          db.from("artist_coins").select("zora_handle, coin_address, payout_address, wallet").eq("artist_id", String(artist.artist_id)).maybeSingle(),
          db.from("artist_wallets").select("artist_id, wallet_address").in("artist_id", [String(artist.artist_id), artistName ? `name:${artistName}` : "name:"]),
        ]);
        const c = coin as { zora_handle?: string | null; coin_address?: string | null; payout_address?: string | null; wallet?: string | null } | null;
        const handle = (c?.zora_handle || (profile as { zora_handle?: string | null } | null)?.zora_handle || "").replace(/^@/, "").trim();
        const isAddr = (a: unknown): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
        const payout = [c?.payout_address, c?.wallet, ...((payWallets ?? []) as Array<{ wallet_address: string | null }>).map((w) => w.wallet_address)].find(isAddr) ?? null;
        zoraPayout = payout;
        if (handle || isAddr(c?.coin_address) || payout) {
          lines.push(
            `Their Zora IS CONNECTED on SONGCHAINN, on their profile and artist record: ${handle ? `Zora account @${handle} (zora.co/@${handle})` : "a Zora account"}${isAddr(c?.coin_address) ? `, creator coin ending ${c!.coin_address!.slice(-4)} (the key to their world and what fans hold)` : ""}${payout ? `, payouts go to their Zora wallet ending ${payout.slice(-4)}` : ""}. Never tell them their Zora or payout wallet is missing or blank. If they ask, confirm it is connected and read the handle and the last four of the wallet. A Zora account is not a wallet to connect in the app; a wallet linked to their login is a separate thing, only needed to buy keys or copies themselves.`,
          );
        }
      } catch {
        /* the rest of the answer stands */
      }
      // Where their tokens stand, so nobody is offered a second coin or told a wrong step.
      try {
        const aid = String(artist.artist_id);
        const { data: pay } = await db.from("artist_wallets").select("artist_id, wallet_address, coin_requested_at").eq("owner_artist_id", aid).maybeSingle();
        const p = pay as { artist_id: string; wallet_address: string | null; coin_requested_at: string | null } | null;
        const [{ data: own }, { data: older }, { count: askedSongs }] = await Promise.all([
          db.from("chain_tokens").select("symbol").eq("kind", "artist").neq("status", "failed").in("ref_id", [p?.artist_id ?? aid, aid]).limit(1),
          db.from("artist_coins").select("coin_address").eq("artist_id", aid).not("coin_address", "is", null).limit(1),
          db.from("songs").select("id", { count: "exact", head: true }).eq("owner_id", uid).not("onchain_requested_at", "is", null),
        ]);
        const symbol = (own as Array<{ symbol: string }> | null)?.[0]?.symbol;
        const has = !!symbol || !!older?.length;
        lines.push(
          `Tokens: payout wallet ${p?.wallet_address ? `SET, ending ${p.wallet_address.slice(-4)}` : "NOT SET (Studio, step 2; needed before any token)"}. Artist coin: ${has ? `they ALREADY HAVE THEIRS${symbol ? ` ($${symbol})` : ""}, so never give request_artist_coin` : p?.coin_requested_at ? "already asked for, with the founder; do not ask again" : "none yet"}. Song tokens asked for: ${askedSongs ?? 0}.`,
        );
      } catch {
        /* the rest of the answer stands */
      }
      // Every world they have, published or being built, by login and by artist id.
      lines.push(...(await worldLines(db, uid, String(artist.artist_id))));
      // What actually happened to what they sent. Without this every "my
      // upload is not showing" got the same advice about file sizes.
      lines.push(...(await uploadLines(db, uid)));
      // Talk to them as the kind of artist they are right now.
      try {
        const { count: liveSongs } = await db
          .from("songs").select("id", { count: "exact", head: true }).eq("owner_id", uid).eq("status", "published");
        const { data: firstFans, count: fanCount } = await db
          .from("day_one_receipts")
          .select("user_id, fan_number", { count: "exact" })
          .eq("kind", "artist")
          .eq("target_id", String(artist.artist_id))
          .order("fan_number", { ascending: true })
          .limit(3);
        const fanIds = ((firstFans ?? []) as Array<{ user_id: string; fan_number: number }>);
        let names = "";
        if (fanIds.length) {
          const { data: profs } = await db.from("audience_profiles").select("user_id, display_name").in("user_id", fanIds.map((f) => f.user_id));
          const byId = new Map(((profs ?? []) as Array<{ user_id: string; display_name: string | null }>).map((p) => [p.user_id, p.display_name]));
          names = fanIds.map((f) => `#${f.fan_number} ${byId.get(f.user_id) || "a fan"}`).join(", ");
        }
        lines.push(
          (liveSongs ?? 0) > 0 || String(artist.artist_id).match(/^\d+$/)
            ? `Speak to them as an ARTIST with music out. Their Day Ones (first fans): ${fanCount ?? 0}${names ? `, starting ${names}` : ""}. They can see and reward them at /day-ones.`
            : "Speak to them as an ARTIST WHOSE FIRST SONG IS NOT LIVE YET: coach them to that first release; everything else opens from it.",
        );
      } catch {
        /* the rest of the answer stands */
      }
      lines.push(...(await careerLines(db, uid, String(artist.artist_id))));
    } else {
      lines.push("Speak to them as a LISTENER (a fan), not an artist. Never offer them artist tools. If they say they make music, the become_artist flow turns this account into an artist account in one tap; the Studio opens after that.");
      // A world can be started before the account turns artist.
      lines.push(...(await worldLines(db, uid, null)));
    }
    // Their own Day Ones, as a fan of other artists.
    try {
      const { data: mine } = await db
        .from("day_one_receipts")
        .select("kind, target_id, fan_number, attestation_uid")
        .eq("user_id", uid)
        .order("fan_number", { ascending: true })
        .limit(200);
      const list = (mine ?? []) as Array<{ kind: string; target_id: string; fan_number: number; attestation_uid: string | null }>;
      if (list.length) {
        const best = list.find((r) => r.kind === "song") ?? list[0];
        let bestName = "";
        if (best.kind === "song") {
          const { data: song } = await db.from("songs").select("title, artist_name").eq("id", best.target_id).maybeSingle();
          bestName = song ? `"${song.title}" by ${song.artist_name}` : "";
        }
        const onChain = list.filter((r) => r.attestation_uid).length;
        lines.push(
          `Day Ones they hold: ${list.length}${bestName ? `, their lowest song number is #${best.fan_number} on ${bestName}` : ""}; ${onChain} recorded on Base.`,
        );
      } else {
        lines.push("They hold no Day Ones yet: the first song they really listen to and like gives them one.");
      }
    } catch {
      /* the rest of the answer stands */
    }

    // The wallets on this account, so wallet questions get a real answer
    // instead of a general one.
    try {
      const { data: purses } = await db
        .from("user_wallets")
        .select("address, provider, is_active")
        .eq("user_id", uid);
      const list = (purses ?? []) as Array<{ address: string; provider: string; is_active: boolean }>;
      if (list.length) {
        const paying = list.find((w) => w.is_active);
        lines.push(
          `Wallets on this account: ${list.length} (${list.map((w) => w.provider).join(", ")}). The one that pays is ${paying ? `${paying.provider} ending ${paying.address.slice(-4)}` : "not chosen yet"}. They switch which one pays on /wallet, which also shows their balance, the records they own and their coins. Never read a whole address out; the last four is enough.`,
        );
      } else {
        lines.push(
          zoraPayout
            ? `No wallet is linked to this login, and that is fine: their earnings already go to their Zora wallet ending ${zoraPayout.slice(-4)}, which is on their artist record. A wallet linked to their login is only needed for them to buy keys or copies themselves; the connect_wallet flow does that if they want it. Never say their payout wallet is missing.`
            : "No wallet on this account yet. They do not need one to listen, post or release; only to own a record or hold a world key. The connect_wallet flow opens the one already on their device.",
        );
      }
    } catch {
      /* the rest of the answer stands */
    }

    // More than one login under one name. Raise it once, kindly, and offer
    // to sort it out; never nag, and never do anything without being asked.
    try {
      const myName = (profile?.display_name ?? "").trim();
      const { count: twins } = myName
        ? await db
            .from("audience_profiles")
            .select("user_id", { count: "exact", head: true })
            .neq("user_id", uid)
            .ilike("display_name", myName)
        : { count: 0 };
      // "Say so once" meant nothing to a model that cannot see its earlier
      // turns past the last twelve, so it raised it again and again. Whether
      // it has already been said is read from what he actually said.
      const { count: raised } = twins
        ? await db
            .from("mosha_messages")
            .select("id", { count: "exact", head: true })
            .eq("user_id", uid)
            .eq("role", "assistant")
            .or("action->>flow.eq.merge_accounts,content.ilike.*logins*")
        : { count: 0 };
      if (twins && raised) {
        lines.push(
          `They have ${(twins ?? 0) + 1} logins here under the name ${profile?.display_name}, and you have ALREADY told them. Do not bring it up again, not even in passing. Only if they raise it themselves, help with [[action:merge_accounts]].`,
        );
      } else if (twins) {
        lines.push(
          `They have ${(twins ?? 0) + 1} logins here under the name ${profile?.display_name}. Say so once, plainly and without alarm: it happens when somebody signs in one way and then another. Ask which one they want to keep, and offer to do it for them with [[action:merge_accounts]]. Everything moves across and nothing is deleted, but it needs them to say the same thing from the other login too. If they would rather leave it, leave it and do not raise it again.`,
        );
      }
    } catch {
      /* the rest of the answer stands */
    }
    // What the last replies opened, so the same flow is not opened again and
    // again at somebody it is not working for.
    try {
      const { data: last } = await db
        .from("mosha_messages")
        .select("action, created_at")
        .eq("user_id", uid)
        .eq("role", "assistant")
        // Notices (a welcome, a counter) share the history but opened nothing.
        .neq("source", "notice")
        .order("created_at", { ascending: false })
        .limit(4);
      const opened = ((last ?? []) as Array<{ action: { type?: string; flow?: string; path?: string } | null }>).map((r) =>
        r.action?.type === "flow" ? String(r.action.flow) : r.action?.type === "go" || r.action?.type === "choose" ? `a link to ${r.action.path}` : "nothing",
      );
      if (opened.length) {
        lines.push(`Your last ${opened.length} replies to them opened, newest first: ${opened.join(", ")}. That is history, not a ban: when they ask for a thing again, open it again. It is only when they tell you it did not work that you stop opening it and say what is in the way instead.`);
      }
    } catch {
      /* the rest of the answer stands */
    }
    lines.push(...memoryLines(readMemory(memory as Record<string, unknown> | null)));
  } catch {
    lines.push("Signed in, but their details could not be read this second; talk to them as a member.");
  }
  return { text: lines.join("\n"), uid };
}

/* ------------------------------------------------------------- memory --- */

const MEMORY_PROMPT = `You keep Mo$ha's private memory about one person on SONGCHAINN, so Mo$ha never makes them explain the same thing twice and never lets them hit the same wall twice. You are given their memory so far as JSON, the newest messages, and whether Mo$ha just sent their problem to the team. Reply with ONE JSON object and nothing else, no code fences, in exactly this shape:
{"preferences": [], "remember": [], "facts": [], "drop": [], "open_problems": [], "solved_problems": [], "notes": ""}
preferences: how they like to be spoken to (tone, length, slang or plain, which language), and what they like. The full updated list of short strings. Never note typos, misspellings or how they spell: Mo$ha always spells correctly, whatever their style.
remember: things they explicitly asked Mo$ha to remember or keep in mind, or told Mo$ha always or never to do. The full updated list.
facts: short stable facts about them: whether they make music or listen, their artist name, city or country, what they are building, their goals. The full updated list.
drop: exact items from the old memory that no longer hold, that the newest messages contradict, or that they asked Mo$ha to forget.
open_problems: only problems, errors or complaints they raised in the NEWEST messages that are not fixed yet, whether new or hit again. Each is {"id": the old id if it is the same problem as one in the old memory (open or solved), else "", "text": one plain line saying what went wrong and where, "reported": true only if Mo$ha just sent this one to the team}.
solved_problems: problems the newest messages show are now fixed or working (they said it works now, fixed, solved, sorted, or thanked Mo$ha after the help worked). Each is {"id": the old open id if there was one, else "", "text": what the problem was, "how_solved": one plain line saying what fixed it}.
notes: one short plain paragraph under 600 characters on how to talk to them and what they are doing here, keeping what still holds.
Every string under 200 characters. Never store passwords, codes, keys, seed phrases, wallet addresses, card or phone numbers, emails, health details, or anything about a different person. Never store Mo$ha's own words as their preference. If nothing changed, return the old values.`;

/* MEMORY-PURE-BEGIN: no Deno, no database. Mirrored by the node test in the session scratchpad (mosha-memory-merge-test.mjs). */

type OpenProblem = { id: string; text: string; first_seen: string; last_seen: string; count: number; returned_after_fix?: boolean };
type SolvedProblem = { id: string; text: string; how_solved: string; solved_at: string };
type Memory = {
  notes: string;
  preferences: string[];
  remember: string[];
  facts: string[];
  open_problems: OpenProblem[];
  solved_problems: SolvedProblem[];
};

const MEMORY_CAPS = { preferences: 12, remember: 20, facts: 12, open_problems: 10, solved_problems: 20 } as const;
const MEMORY_ITEM_MAX = 200;
const MEMORY_NOTES_MAX = 1200;
/** The same problem seen again within this window is the same occurrence, not a recurrence. */
const RECUR_GAP_MS = 60 * 60 * 1000;

/** A secret written out ("my password is ...") or a health detail: the whole item is dropped. */
const SECRET_VALUE_RE = /\b(pass ?words?|passcodes?|pass ?phrases?|seed phrases?|recovery phrases?|secret phrases?|mnemonic|private keys?|secret keys?|api keys?|pin|otp|cvv|cvc|verification code|login code)\b\s*(?:is|was|=|:)\s*\S+/i;
const HEALTH_RE = /\b(diagnos\w*|hiv|aids|cancer|diabet\w*|depress\w*|bipolar|schizo\w*|pregnan\w*|miscarriage|medication|prescription|chemo\w*|therapy|therapist|disease|illness|mental health|suicid\w*|self[- ]harm)\b/i;

/** A message worth updating memory for right away rather than waiting for the cadence. */
const MEMORY_SIGNAL_RE = /\b(remember|keep in mind|forget|note (?:this|that)|i prefer|i'?d rather|i like|i love|i hate|i want you to|call me|don'?t|do not|never|always|stop|problem|issue|error|bug|broke|broken|not working|isn'?t working|doesn'?t work|does not work|won'?t|can'?t|cannot|couldn'?t|fail(?:ed|ing|s)?|stuck|wrong|missing|not showing|disappeared|crash(?:ed|es)?|works now|working now|it works|fixed|solved|sorted|resolved|thanks?|thank you|thx|appreciate)\b/i;

function hasMemorySignal(text: string): boolean {
  return MEMORY_SIGNAL_RE.test(text);
}

/** Wallets, cards, phones, emails and long tokens swapped out; secrets and health details refused (null). */
function scrubMemoryText(input: unknown, max = MEMORY_ITEM_MAX): string | null {
  if (typeof input !== "string") return null;
  let s = input.replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (SECRET_VALUE_RE.test(s) || HEALTH_RE.test(s)) return null;
  // Mo$ha copied a remembered "intentional typos" preference and wrote "strem" in
  // steps a user forwarded to a friend (9 Oct 2026). Spelling is never a preference.
  if (/\b(typos?|misspell\w*|mis-spell\w*|spelling mistakes?|bad spelling)\b/i.test(s)) return null;
  s = s
    .replace(/\b0x[a-fA-F0-9]{20,}\b/g, "[wallet]")
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.eth\b/gi, "[wallet]")
    .replace(/\bbc1[a-z0-9]{25,60}\b/gi, "[wallet]")
    .replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, "[wallet]")
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, "[number]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[number]" : m))
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[removed]");
  if (s.replace(/\[(wallet|email|number|removed)\]/g, "").replace(/[^a-z0-9]/gi, "").length < 3) return null;
  return s.slice(0, max);
}

function normMemoryText(s: string): string {
  return s.toLowerCase().replace(/\(reported to the team\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Case-insensitive, punctuation-blind; a longer line containing a shorter one counts as the same. */
function sameMemoryText(a: string, b: string): boolean {
  const x = normMemoryText(a);
  const y = normMemoryText(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 12 && (x.includes(y) || y.includes(x));
}

function problemId(text: string): string {
  let h = 5381;
  for (const ch of normMemoryText(text)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `p${h.toString(36)}`;
}

function cleanMemoryList(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x
    .map((v) => (typeof v === "string" ? v : v && typeof v === "object" ? (v as { text?: unknown }).text : null))
    .map((v) => scrubMemoryText(v))
    .filter((v): v is string => !!v);
}

function dedupeMemoryList(list: string[], cap: number): string[] {
  const out: string[] = [];
  for (const s of list) if (!out.some((o) => sameMemoryText(o, s))) out.push(s);
  return out.slice(0, cap);
}

/** Whatever the row holds (or null, or a row from before the structured columns), as a clean Memory. */
function readMemory(row: Record<string, unknown> | null): Memory {
  const r = row ?? {};
  const iso = (v: unknown, fallback: string) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : fallback);
  const epoch = new Date(0).toISOString();
  const open = (Array.isArray(r.open_problems) ? r.open_problems : [])
    .map((p: Record<string, unknown>) => {
      const text = scrubMemoryText(p?.text);
      if (!text) return null;
      const first = iso(p.first_seen, epoch);
      return {
        id: typeof p.id === "string" && p.id ? p.id : problemId(text),
        text,
        first_seen: first,
        last_seen: iso(p.last_seen, first),
        count: typeof p.count === "number" && p.count > 0 ? Math.floor(p.count) : 1,
        ...(p.returned_after_fix === true ? { returned_after_fix: true } : {}),
      } as OpenProblem;
    })
    .filter((p): p is OpenProblem => !!p);
  const solved = (Array.isArray(r.solved_problems) ? r.solved_problems : [])
    .map((p: Record<string, unknown>) => {
      const text = scrubMemoryText(p?.text);
      if (!text) return null;
      return {
        id: typeof p.id === "string" && p.id ? p.id : problemId(text),
        text,
        how_solved: scrubMemoryText(p.how_solved) ?? "",
        solved_at: iso(p.solved_at, epoch),
      } as SolvedProblem;
    })
    .filter((p): p is SolvedProblem => !!p);
  return {
    notes: typeof r.notes === "string" ? r.notes : "",
    preferences: dedupeMemoryList(cleanMemoryList(r.preferences), MEMORY_CAPS.preferences),
    remember: dedupeMemoryList(cleanMemoryList(r.remember), MEMORY_CAPS.remember),
    facts: dedupeMemoryList(cleanMemoryList(r.facts), MEMORY_CAPS.facts),
    open_problems: open.slice(0, MEMORY_CAPS.open_problems),
    solved_problems: solved.slice(0, MEMORY_CAPS.solved_problems),
  };
}

/** The model's reply as an object, or null when it is not one (then the old memory stands). */
function parseMemoryJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/```(?:json)?/gi, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Old memory + what the model proposed = new memory, decided here in code:
 * lists deduped and capped (newest first), dropped items removed, a problem
 * marked solved moved out of open with how it was solved, a problem seen
 * again bumped (count and last_seen), a solved problem seen again reopened
 * as having come back after its fix, and a report Mo$ha sent recorded as an
 * open problem "reported to the team". A null proposal keeps the old memory
 * (only the report, if any, is added).
 */
function mergeMemory(old: Memory, proposal: Record<string, unknown> | null, opts: { now: string; reportedText?: string | null }): Memory {
  const now = opts.now;
  const nowMs = Date.parse(now);
  let open = old.open_problems.map((p) => ({ ...p }));
  let solved = old.solved_problems.map((p) => ({ ...p }));
  let preferences = old.preferences;
  let remember = old.remember;
  let facts = old.facts;
  let notes = old.notes;

  const markReported = (p: OpenProblem) => {
    if (!/\(reported to the team\)/i.test(p.text)) p.text = `${p.text.slice(0, MEMORY_ITEM_MAX - 24)} (reported to the team)`;
  };

  /** The same problem hit (again): bump it, reopen it if it was solved, or add it. */
  const seeOpen = (text: string, id: string | null, reported: boolean, justSolved: SolvedProblem[]) => {
    if (justSolved.some((s) => (id && s.id === id) || sameMemoryText(s.text, text))) return;
    const i = open.findIndex((p) => (id && p.id === id) || sameMemoryText(p.text, text));
    if (i >= 0) {
      const p = open[i];
      if (nowMs - Date.parse(p.last_seen) > RECUR_GAP_MS) p.count += 1;
      p.last_seen = now;
      if (reported) markReported(p);
      open.splice(i, 1);
      open.unshift(p);
      return;
    }
    const before = solved.find((s) => (id && s.id === id) || sameMemoryText(s.text, text));
    const fresh: OpenProblem = before
      ? { id: before.id, text, first_seen: now, last_seen: now, count: 2, returned_after_fix: true }
      : { id: problemId(text), text, first_seen: now, last_seen: now, count: 1 };
    if (reported) markReported(fresh);
    open.unshift(fresh);
  };

  if (proposal) {
    const drop = cleanMemoryList(proposal.drop);
    const keep = (s: string) => !drop.some((d) => sameMemoryText(d, s));
    preferences = dedupeMemoryList([...cleanMemoryList(proposal.preferences), ...old.preferences].filter(keep), MEMORY_CAPS.preferences);
    remember = dedupeMemoryList([...cleanMemoryList(proposal.remember), ...old.remember].filter(keep), MEMORY_CAPS.remember);
    facts = dedupeMemoryList([...cleanMemoryList(proposal.facts), ...old.facts].filter(keep), MEMORY_CAPS.facts);
    open = open.filter((p) => keep(p.text));
    solved = solved.filter((p) => keep(p.text));

    const justSolved: SolvedProblem[] = [];
    for (const raw of Array.isArray(proposal.solved_problems) ? proposal.solved_problems : []) {
      const item = (raw ?? {}) as Record<string, unknown>;
      const text = scrubMemoryText(item.text);
      if (!text) continue;
      const id = typeof item.id === "string" && item.id ? item.id : null;
      const how = scrubMemoryText(item.how_solved) ?? "";
      const i = open.findIndex((p) => (id && p.id === id) || sameMemoryText(p.text, text));
      const was = i >= 0 ? open.splice(i, 1)[0] : null;
      const entry: SolvedProblem = {
        id: was?.id ?? id ?? problemId(text),
        text: (was?.text ?? text).replace(/\s*\(reported to the team\)/i, ""),
        how_solved: how,
        solved_at: now,
      };
      solved = solved.filter((s) => s.id !== entry.id && !sameMemoryText(s.text, entry.text));
      solved.unshift(entry);
      justSolved.push(entry);
    }

    let reportPlaced = false;
    for (const raw of Array.isArray(proposal.open_problems) ? proposal.open_problems : []) {
      const item = (typeof raw === "string" ? { text: raw } : raw ?? {}) as Record<string, unknown>;
      const text = scrubMemoryText(item.text);
      if (!text) continue;
      const reported = !!opts.reportedText && item.reported === true;
      if (reported) reportPlaced = true;
      seeOpen(text, typeof item.id === "string" && item.id ? item.id : null, reported, justSolved);
    }
    if (opts.reportedText && !reportPlaced) {
      const t = scrubMemoryText(opts.reportedText);
      if (t) seeOpen(t, null, true, []);
    }

    const freshNotes = scrubMemoryText(proposal.notes, MEMORY_NOTES_MAX);
    if (freshNotes) notes = freshNotes;
  } else if (opts.reportedText) {
    const t = scrubMemoryText(opts.reportedText);
    if (t) seeOpen(t, null, true, []);
  }

  open.sort((a, b) => b.last_seen.localeCompare(a.last_seen));
  solved.sort((a, b) => b.solved_at.localeCompare(a.solved_at));
  return {
    notes: notes.slice(0, MEMORY_NOTES_MAX),
    preferences,
    remember,
    facts,
    open_problems: open.slice(0, MEMORY_CAPS.open_problems),
    solved_problems: solved.slice(0, MEMORY_CAPS.solved_problems),
  };
}

/** The memory as lines of the live context. */
function memoryLines(m: Memory): string[] {
  const day = (iso: string) => iso.slice(0, 10);
  const out: string[] = [];
  if (m.remember.length) out.push(`Things they asked you to keep in mind (honour every one, every time): ${m.remember.join("; ")}.`);
  if (m.preferences.length) out.push(`How they like it: ${m.preferences.join("; ")}.`);
  if (m.facts.length) out.push(`What you know about them: ${m.facts.join("; ")}.`);
  if (m.open_problems.length) {
    out.push(
      `Problems they have hit that are still open (check the facts you were given; if it is now fixed, tell them): ${m.open_problems
        .map((p) => `"${p.text}" (first ${day(p.first_seen)}, last ${day(p.last_seen)}${p.count > 1 ? `, hit ${p.count} times` : ""}${p.returned_after_fix ? ", CAME BACK after it had been fixed, so treat it as broken again and send a report" : ""})`)
        .join("; ")}.`,
    );
  }
  if (m.solved_problems.length) {
    out.push(
      `Problems that were solved before (if the same thing shows up again, say you remember it and apply the fix that worked, and say it is being passed on if it keeps coming back): ${m.solved_problems
        .map((p) => `"${p.text}", fixed by: ${p.how_solved || "not recorded"} (${day(p.solved_at)})`)
        .join("; ")}.`,
    );
  }
  const notes = m.notes.trim();
  if (notes) out.push(`Your private notes on this person from earlier chats (use them, never recite them):\n${notes}`);
  return out;
}

/* MEMORY-PURE-END */

/**
 * The exchange is written down. Memory is updated at once when the person's
 * message carries a signal (a problem, a fix, a preference, "remember") or a
 * report went to the team, and otherwise every few exchanges. Runs after the
 * reply is sent.
 */
async function remember(db: Db, uid: string, turns: Turn[], reply: string, action: Action | undefined, reported: boolean, surface: string, attachments: MoshaAttachment[] = []): Promise<void> {
  const last = turns[turns.length - 1];
  if (!last || last.role !== "user") return;
  // One history per person since 13 Sep 2026: the chat window and the Inbox
  // both write here, and source says which one it was said in.
  const source = surface === "inbox" ? "inbox" : "chat";
  try {
    const rows = [
      { user_id: uid, role: "user", content: last.content.slice(0, 4000), source },
      { user_id: uid, role: "assistant", content: reply.slice(0, 4000), action: action ?? null, source },
    ];
    if (attachments.length) {
      // The files ride on the person's line. Before the attachments column
      // exists that insert fails as a whole, so the exchange is written without them.
      const { error } = await db.from("mosha_messages").insert([{ ...rows[0], attachments }, { ...rows[1], attachments: [] }]);
      if (error) {
        console.warn("mosha-chat: could not keep the attachments, writing the exchange without them", error.message);
        await db.from("mosha_messages").insert(rows);
      }
    } else {
      await db.from("mosha_messages").insert(rows);
    }
  } catch (err) {
    console.error("mosha-chat: could not write the exchange down", err);
  }

  try {
    const { data: row } = await db.from("mosha_memory").select("*").eq("user_id", uid).maybeSingle();
    const old = readMemory(row as Record<string, unknown> | null);
    const since = (((row as { turns_since?: number } | null)?.turns_since) ?? 0) + 1;
    const due = reported || hasMemorySignal(last.content) || since >= 3 || (!old.notes && since >= 2);
    const nowIso = new Date().toISOString();
    if (!due) {
      await db.from("mosha_memory").upsert({ user_id: uid, turns_since: since, updated_at: nowIso });
      return;
    }
    const recent = [...turns.slice(-6), { role: "assistant" as const, content: reply }]
      .map((t) => `${t.role}: ${t.content.slice(0, 700)}`)
      .join("\n");
    const raw = await llm(
      db,
      MEMORY_PROMPT,
      "",
      [{
        role: "user",
        content: `OLD MEMORY:\n${JSON.stringify(old)}\n\nNEWEST MESSAGES:\n${recent}\n\n${reported ? "Mo$ha just sent their problem to the team with a report." : "No report was sent in this reply."}`,
      }],
      900,
    );
    const proposal = parseMemoryJson(raw);
    if (!proposal) console.warn("mosha-chat: memory reply was not JSON; keeping the old memory");
    const merged = mergeMemory(old, proposal, { now: nowIso, reportedText: reported ? last.content.slice(0, 160) : null });
    const { error } = await db.from("mosha_memory").upsert({ user_id: uid, ...merged, turns_since: 0, updated_at: nowIso });
    if (error) {
      // Before the structured-memory migration only notes can be written.
      await db.from("mosha_memory").upsert({ user_id: uid, notes: merged.notes, turns_since: 0, updated_at: nowIso });
    }
  } catch (err) {
    console.error("mosha-chat: could not update the memory", err);
  }
}

/* ------------------------------------------------------------- report --- */

/**
 * What the person told Mo$ha, sent to the founders' inbox as them, through the
 * same door Report a bug uses. True only when it really landed, so Mo$ha never
 * says "sent to the team" about something that was not.
 */
async function passItOn(token: string | null, turns: Turn[], page: string | null, db?: Db, files: MoshaAttachment[] = []): Promise<boolean> {
  const said = turns.filter((t) => t.role === "user").slice(-6).map((t) => `- ${t.content}`).join("\n");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  try {
    // The screenshots go with the report: a private picture as its storage path
    // and a link good for 7 days, a song on R2 as its public link.
    const attachments = db && files.length
      ? await Promise.all(
        files.map(async (a) => ({
          id: a.id,
          kind: a.kind,
          name: a.name,
          mime: a.mime,
          size: a.size,
          storage: a.storage,
          ...(a.path ? { path: a.path } : {}),
          ...(a.durationSec ? { durationSec: a.durationSec } : {}),
          url: a.storage === "private" && a.path ? (await signAttachment(db, a.path, 7 * 24 * 3600)) ?? "" : a.url,
        })),
      )
      : [];
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/founder-inbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anon, Authorization: `Bearer ${token || anon}` },
      body: JSON.stringify({
        kind: "bug",
        subject: "Sent through Mo$ha",
        text: `What they told Mo$ha, newest last:\n${said}`.slice(0, 6000),
        page: page ?? "mosha-chat",
        ...(attachments.length ? { attachments } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    return res.ok && data?.success === true;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- serve --- */

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const raw = Array.isArray(body?.messages) ? body.messages : [];
    // Files can come with no words at all, and that message still counts.
    const sentFiles = Array.isArray(body?.attachments) && body.attachments.length > 0 && body?.silent !== true;
    if (sentFiles && raw.length) {
      const lastRaw = raw[raw.length - 1];
      if (lastRaw && typeof lastRaw === "object" && lastRaw.role === "user" && (typeof lastRaw.content !== "string" || !lastRaw.content.trim())) {
        raw[raw.length - 1] = { role: "user", content: FILES_ONLY_TEXT };
      }
    }
    const turns: Turn[] = raw
      .filter((m: { role?: string; content?: string }) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string" && m.content.trim())
      .slice(-12)
      .map((m: { role: "user" | "assistant"; content: string }) => ({ role: m.role, content: m.content.trim().slice(0, 1500) }));
    if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
      return json({ error: "Say something first." }, 400);
    }
    while (turns.length && turns[0].role !== "user") turns.shift();

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const db = admin();
    const extra: Extra = {
      recent: Array.isArray(body?.recent)
        ? body.recent.filter((r: unknown) => typeof r === "string").slice(-12).map((r: string) => r.slice(0, 160))
        : [],
      editWhere: typeof body?.editWhere === "string" ? body.editWhere : null,
      surface: typeof body?.surface === "string" ? body.surface.slice(0, 20) : "bubble",
    };
    // An automatic ask from the card riding along on the builder. The person
    // did not type it, so it is not written into their chat history.
    const silent = body?.silent === true;
    const { text: live, uid } = await liveContext(db, token || null, typeof body?.page === "string" ? body.page.slice(0, 60) : null, extra);

    // The files with the newest message, checked; and the ones sent earlier in
    // this conversation, so a release agreed over a few turns still has them.
    const attachments = silent ? [] : cleanAttachments(body?.attachments, uid, projectHost());
    const [{ images, seen }, earlier] = await Promise.all([
      attachments.length ? imagesForModel(db, attachments) : Promise.resolve({ images: [] as ModelImage[], seen: new Set<string>() }),
      uid && !silent ? earlierFiles(db, uid) : Promise.resolve([] as MoshaAttachment[][]),
    ]);
    const fileNote = attachments.length
      ? filesLine(attachments, seen)
      : sentFiles && !uid
        ? "[They tried to attach files, but files can only be sent from a signed-in account. Say so in one line and invite them to sign up with [[action:go:/?auth=signup]].]"
        : sentFiles
          ? "[They tried to attach files, but none of them came through. Say so plainly and ask them to send them again.]"
          : "";
    const modelTurns = fileNote
      ? turns.map((t, i) => (i === turns.length - 1 ? { role: t.role, content: `${t.content}\n\n${fileNote}` } : t))
      : turns;
    const earlierLine = earlierFilesLine(earlier);

    const { reply, action: picked, report } = splitAction(await ask(db, earlierLine ? `${live}\n${earlierLine}` : live, modelTurns, images));
    let action = picked;
    if (action?.type === "flow" && action.flow === "release_files") {
      // The release flow gets every file of this conversation; a private one
      // with a fresh link for the preview (its path stays the lasting key).
      const files = await Promise.all(
        conversationFiles(earlier, attachments).map(async (a) =>
          a.storage === "private" && a.path ? { ...a, url: (await signAttachment(db, a.path, 3600)) ?? a.url } : a
        ),
      );
      action = { ...action, attachments: files };
    }
    let words = reply || "Say that again for me, one more time.";
    if (action?.type === "do" && action.op === "set_bio" && action.arg) action = { ...action, arg: inTheirWords(action.arg, turns) };
    if (action?.type === "do" && action.op === "set_profile_photo") {
      // The picture is the newest one they sent, named by its own path in their folder.
      const photo = [...earlier.flat(), ...attachments].filter((a) => a.kind === "image" && a.storage === "private" && a.path).pop();
      if (photo?.path) action = { type: "do", op: "set_profile_photo", arg: photo.path };
      else {
        action = undefined;
        words = "Send me the picture right here with the paperclip and I will put it on your profile.";
      }
    }
    // Only a report that really landed may be called sent.
    let reported = false;
    if (report && !silent) {
      // The newest message's files, or else the pictures sent earlier in the chat.
      const reportFiles = attachments.length ? attachments : earlier.flat().filter((a) => a.kind === "image").slice(-6);
      reported = await passItOn(token || null, turns, typeof body?.page === "string" ? body.page.slice(0, 60) : null, db, reportFiles);
      if (!reported) {
        words = `${words}\n\nThat did not reach the team just now, and I will not pretend it did. Tap Report a bug in the menu, or write to songchaindao@gmail.com.`;
      }
    }

    // A public Room answer is not part of their private history with Mo$ha.
    if (uid && !silent && extra.surface !== "room") {
      const work = remember(db, uid, turns, words, action, reported, extra.surface, attachments);
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
      else void work;
    }

    return json({ reply: words, ...(action ? { action } : {}) });
  } catch (err) {
    console.error("mosha-chat error:", err);
    return json({
      reply: "My line dropped for a second. Ask me again, and if it keeps happening, songchaindao@gmail.com is a real person who will help.",
      degraded: true,
    });
  }
});
