import { useEffect, useMemo, useRef, useState } from 'react';
import { ArtistName } from '@/components/ArtistName';
import { Disc3, Music2, PauseCircle, PlayCircle, Shuffle, User2 } from 'lucide-react';
import { Navigation } from '@/components/Navigation';
import { AudioPlayer } from '@/components/AudioPlayer';
import { AnimatedBackground } from '@/components/ui/animated-background';
import { AmbientBackground } from '@/components/AmbientBackground';
import { Button } from '@/components/ui/button';
import { usePlayerActions, usePlayerState } from '@/context/PlayerContext';
import { Song, songInArtistCatalog } from '@/data/musicData';
import { useLiveCatalog } from '@/hooks/useLiveCatalog';
import { useDjTraits } from '@/hooks/useDjTraits';
import { buildDjSet, DJ_MOODS, type DjMood, type SetEntry } from '@/lib/djBrain';
import { planMixes } from '@/lib/djMix';

type DjMode = 'artists' | 'all-songs' | 'catalogs';

/* The set playing, kept outside the page so walking away and back still shows what is next. */
let liveSet: { entries: SetEntry[]; label: string } | null = null;

export default function DjShuffle() {
  const [mode, setMode] = useState<DjMode>('all-songs');
  const [selectedArtistIds, setSelectedArtistIds] = useState<string[]>([]);
  const [selectedCatalogIds, setSelectedCatalogIds] = useState<string[]>([]);
  const [mood, setMood] = useState<DjMood>('journey');
  const [set, setSet] = useState(liveSet);
  const traits = useDjTraits();
  const { playQueue, pause } = usePlayerActions();
  const { currentSong, isPlaying } = usePlayerState();
  /* The DJ's own clip runs only while the DJ is on and the music is actually
     playing: it starts with Start Shuffle and stops the moment the music does. */
  const [djOn, setDjOn] = useState(Boolean(liveSet));
  const clipRef = useRef<HTMLVideoElement>(null);
  const rolling = djOn && isPlaying;
  useEffect(() => {
    const el = clipRef.current;
    if (!el) return;
    if (rolling) void el.play().catch(() => undefined);
    else el.pause();
  }, [rolling]);

  /* The founding catalogue plus everything published since, so an artist who
     joins today is in the DJ's crates as soon as their first song is live. */
  const { songs: allSongs, artists: allArtists, catalogs: allCatalogs } = useLiveCatalog();

  const selectedArtistSongs = useMemo(
    () => allSongs.filter((song) => selectedArtistIds.some((id) => songInArtistCatalog(song, id))),
    [allSongs, selectedArtistIds]
  );

  const selectedCatalogSongs = useMemo(() => {
    const songIds = new Set(
      allCatalogs.filter((catalog) => selectedCatalogIds.includes(catalog.id)).flatMap((catalog) => catalog.songIds)
    );
    return allSongs.filter((song) => songIds.has(song.id));
  }, [allSongs, allCatalogs, selectedCatalogIds]);

  const canStart =
    mode === 'all-songs' ||
    (mode === 'artists' && selectedArtistSongs.length > 0) ||
    (mode === 'catalogs' && selectedCatalogSongs.length > 0);

  const sourceSongs: Song[] =
    mode === 'artists' ? selectedArtistSongs : mode === 'catalogs' ? selectedCatalogSongs : allSongs;

  /* Who is in the crate: every artist the shuffle draws from, with how many of their songs. */
  const rotation = useMemo(() => {
    const songs = set ? set.entries.map((e) => e.song) : sourceSongs;
    const byArtist = new Map<string, { id: string; name: string; count: number }>();
    for (const s of songs) {
      const k = String(s.artistId ?? s.artist);
      const row = byArtist.get(k) ?? { id: String(s.artistId ?? ''), name: s.artist, count: 0 };
      row.count += 1;
      byArtist.set(k, row);
    }
    return { songs: songs.length, artists: [...byArtist.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
  }, [set, sourceSongs]);

  const upNext = useMemo(() => {
    if (!set) return [];
    const i = currentSong ? set.entries.findIndex((e) => e.song.id === currentSong.id) : -1;
    return set.entries.slice(i + 1, i + 7);
  }, [set, currentSong]);
  const nowMix = useMemo(() => set?.entries.find((e) => e.song.id === currentSong?.id)?.mix ?? null, [set, currentSong]);

  const startDjShuffle = () => {
    setDjOn(true);
    // One artist picked is the only time an artist plays twice running.
    const oneArtist = mode === 'artists' && selectedArtistIds.length === 1;
    const entries = buildDjSet(sourceSongs, traits, { mood, oneArtist });
    if (!entries.length) return;
    planMixes(entries.slice(1).flatMap((e, i) => (e.mix ? [{ from: entries[i].song.id, to: e.song.id, plan: e.mix }] : [])));
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const label =
      mode === 'all-songs' ? 'All songs' : mode === 'catalogs' ? plural(selectedCatalogIds.length, 'catalog') : plural(selectedArtistIds.length, 'artist');
    liveSet = { entries, label };
    setSet(liveSet);
    playQueue(entries.map((e) => e.song), { startIndex: 0, keepOrder: true });
    try {
      localStorage.setItem('songchainn_dj_shuffle_active', '1');
    } catch {
      void 0;
    }
  };

  const stopDjShuffle = () => {
    setDjOn(false);
    liveSet = null;
    setSet(null);
    pause();
    try {
      localStorage.removeItem('songchainn_dj_shuffle_active');
    } catch {
      void 0;
    }
  };

  const toggleSelect = (id: string, selected: string[], setSelected: (ids: string[]) => void) => {
    if (selected.includes(id)) {
      setSelected(selected.filter((entry) => entry !== id));
      return;
    }
    setSelected([...selected, id]);
  };

  return (
    <div className="min-h-screen bg-background relative isolate">
      <AnimatedBackground variant="default" />
      <AmbientBackground
        pool="djShuffle"
        opacity={0.24}
        overlay="card"
        zoom
        particles
        glow
        className="fixed -z-10"
      />
      <Navigation />
      <main className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 lg:pl-28 pt-4 sm:pt-6 relative z-10 space-y-6">
        <section className="rounded-3xl border border-cyan-400/30 bg-black/65 overflow-hidden">
          <div className="grid gap-4 p-4 md:grid-cols-[1.1fr_0.9fr] md:p-6">
            <div className="space-y-3">
              <p className="inline-flex items-center gap-2 rounded-full border border-cyan-300/40 bg-cyan-500/15 px-3 py-1 text-xs font-semibold text-cyan-100">
                <Shuffle className="h-3.5 w-3.5" />
                DJ Shuffle
              </p>
              <h1 className="text-3xl font-bold text-white sm:text-4xl">DJ $huffle</h1>
              <p className="text-sm text-zinc-200 sm:text-base">
                Pick artists, songs or catalogs. DJ $huffle mixes them the way DJ Afrikah does on ZAO MixZ: in key, in tempo, riddims back to back, a different move every change, and never the same artist twice in a row unless you picked just one.
              </p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mood of the set">
                {DJ_MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMood(m.id)}
                    title={m.hint}
                    aria-pressed={mood === m.id}
                    className={`min-h-[36px] rounded-full border px-3 py-1.5 text-xs transition ${
                      mood === m.id ? 'border-emerald-300/60 bg-emerald-500/20 text-emerald-100' : 'border-white/15 bg-black/40 text-zinc-200 hover:border-cyan-300/40'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={startDjShuffle} disabled={!canStart} className="bg-emerald-400 text-black hover:bg-emerald-300">
                  <PlayCircle className="mr-2 h-4 w-4" />
                  Start Shuffle
                </Button>
                <Button variant="outline" onClick={stopDjShuffle} className="border-cyan-300/40 bg-cyan-500/10 text-cyan-100 hover:bg-cyan-500/20">
                  <PauseCircle className="mr-2 h-4 w-4" />
                  Stop DJ
                </Button>
              </div>
              <p className="text-xs text-zinc-300">
                Now Playing: {currentSong ? `${currentSong.title} · ${currentSong.artist}` : 'Nothing yet'} {isPlaying ? '(Live)' : ''}
              </p>
              {set && nowMix && <p className="text-xs text-emerald-200/90">Mixed in: {nowMix.why}</p>}
            </div>
            <div className="rounded-2xl border border-cyan-300/25 bg-black/45 p-2">
              <video
                ref={clipRef}
                src="/dj-shuffle.mp4"
                poster="/dj-shuffle.jpg"
                muted
                loop
                playsInline
                preload="metadata"
                aria-label={rolling ? "DJ $huffle, live" : "DJ $huffle, waiting for the music"}
                className="h-full w-full rounded-xl object-cover"
              />
            </div>
          </div>
        </section>

        <section className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-3xl border border-cyan-400/25 bg-black/55 p-4 sm:p-6 space-y-3 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold text-white">In rotation</h2>
              <span className="text-xs text-zinc-400">{set ? `${set.label}, playing` : mode === 'all-songs' ? 'All songs' : 'Your picks'}</span>
            </div>
            <p className="text-sm text-zinc-300">
              {rotation.artists.length} {rotation.artists.length === 1 ? 'artist' : 'artists'}, {rotation.songs} {rotation.songs === 1 ? 'song' : 'songs'}
            </p>
            {rotation.artists.length === 0 ? (
              <p className="text-sm text-zinc-400">Pick at least one {mode === 'catalogs' ? 'catalog' : 'artist'} below.</p>
            ) : (
              <div className="flex max-h-[220px] flex-wrap gap-1.5 overflow-y-auto pr-1">
                {rotation.artists.map((a) => (
                  <span key={a.id || a.name} className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-black/40 px-2.5 py-1 text-xs text-zinc-100">
                    <span className="truncate"><ArtistName name={a.name} artistId={a.id || undefined} size={12} /></span>
                    <span className="shrink-0 text-zinc-400">{a.count}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="rounded-3xl border border-cyan-400/25 bg-black/55 p-4 sm:p-6 space-y-3 min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white"><Disc3 className="h-4 w-4 text-emerald-300" />Up next in the mix</h2>
            {upNext.length === 0 ? (
              <p className="text-sm text-zinc-400">{set ? 'That was the last song in this set.' : 'Start the shuffle and the next songs show here, with how each one gets mixed in.'}</p>
            ) : (
              <ol className="space-y-2">
                {upNext.map((e) => (
                  <li key={e.song.id} className="min-w-0 rounded-xl border border-white/10 bg-black/30 px-3 py-2">
                    <div className="truncate text-sm text-zinc-100">{e.song.title}</div>
                    <div className="truncate text-xs text-zinc-400"><ArtistName name={e.song.artist} artistId={e.song.artistId} size={12} /></div>
                    {e.mix && <div className="truncate text-[11px] text-emerald-200/80">{e.mix.why}</div>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>

        <section className="rounded-3xl border border-cyan-400/25 bg-black/55 p-4 sm:p-6 space-y-4">
          <h2 className="text-xl font-semibold text-white">Shuffle Setup</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            <Button type="button" variant={mode === 'artists' ? 'default' : 'outline'} onClick={() => setMode('artists')} className="justify-start">
              <User2 className="mr-2 h-4 w-4" />
              Shuffle Artist
            </Button>
            <Button type="button" variant={mode === 'all-songs' ? 'default' : 'outline'} onClick={() => setMode('all-songs')} className="justify-start">
              <Music2 className="mr-2 h-4 w-4" />
              Shuffle All Songs
            </Button>
            <Button type="button" variant={mode === 'catalogs' ? 'default' : 'outline'} onClick={() => setMode('catalogs')} className="justify-start">
              <Shuffle className="mr-2 h-4 w-4" />
              Shuffle Catalogs
            </Button>
          </div>

          {mode === 'artists' && (
            <div className="space-y-2">
              <p className="text-sm text-zinc-200">Pick one or more artists.</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-[320px] overflow-y-auto pr-1">
                {allArtists.map((artist) => (
                  <button
                    key={artist.id}
                    type="button"
                    onClick={() => toggleSelect(artist.id, selectedArtistIds, setSelectedArtistIds)}
                    className={`rounded-xl border px-3 py-2 text-left text-sm transition ${
                      selectedArtistIds.includes(artist.id)
                        ? 'border-emerald-300/50 bg-emerald-500/20 text-emerald-100'
                        : 'border-white/15 bg-black/40 text-zinc-100 hover:border-cyan-300/40'
                    }`}
                  >
                    <ArtistName name={artist.name} artistId={artist.id} size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'catalogs' && (
            <div className="space-y-2">
              <p className="text-sm text-zinc-200">Pick one or more catalogs.</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-[320px] overflow-y-auto pr-1">
                {allCatalogs.map((catalog) => (
                  <button
                    key={catalog.id}
                    type="button"
                    onClick={() => toggleSelect(catalog.id, selectedCatalogIds, setSelectedCatalogIds)}
                    className={`rounded-xl border px-3 py-2 text-left text-sm transition ${
                      selectedCatalogIds.includes(catalog.id)
                        ? 'border-cyan-300/50 bg-cyan-500/20 text-cyan-100'
                        : 'border-white/15 bg-black/40 text-zinc-100 hover:border-cyan-300/40'
                    }`}
                  >
                    {catalog.title}
                    <span className="ml-1 text-xs text-zinc-400">· <ArtistName name={catalog.artist} artistId={catalog.artistId} size={12} /></span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </main>
      <AudioPlayer />
    </div>
  );
}
