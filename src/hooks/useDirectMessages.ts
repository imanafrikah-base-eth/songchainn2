import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { cleanDmAttachments, type DmAttachment } from '@/lib/dmMedia';

/**
 * People messaging people.
 *
 * The inbox that existed before this was one thread per person, and the only
 * one on the other end was Mo$ha. That inbox still works and is untouched. This
 * is the other half: real conversations between two listeners, with a song able
 * to ride along inside a message, because on a music app the most natural thing
 * one person sends another is a record.
 *
 * Every write goes through an RPC rather than a raw insert, so a block is
 * enforced on the way in. There is deliberately no client insert grant on any of
 * these tables.
 *
 * A fan messages a musician only while holding the musician's artist coin. The
 * RPCs refuse with an error starting COIN_REQUIRED; see useArtistDmAccess for
 * the check that lifts it.
 */

export interface Conversation {
  conversation_id: string;
  other_user_id: string;
  other_name: string;
  other_avatar: string | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  last_sender_id: string | null;
  unread: number;
  is_archived: boolean;
}

export interface DirectMessage {
  id: string;
  conversation_id: string;
  sender_user_id: string;
  body: string | null;
  song_id: string | null;
  playlist_id: string | null;
  is_deleted: boolean;
  created_at: string;
  /** Photos, video, audio and files sent with the message. */
  attachments?: DmAttachment[];
}

/** An RPC error as something a person can read, without the machine prefix. */
export function friendlyDmError(message: string | null | undefined): string {
  if (!message) return 'Something went wrong. Try again.';
  if (message.includes('COIN_REQUIRED')) return "Hold this artist's coin to message them";
  return message;
}

/** Open (or find) the one-to-one conversation with somebody. */
export async function openConversationWith(otherUserId: string): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await supabase.rpc('open_conversation' as never, {
    _other_user_id: otherUserId,
  } as never);
  if (error || !data) return { id: null, error: error?.message ?? 'Could not open the conversation' };
  return { id: data as unknown as string, error: null };
}

export function useConversations() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) {
      setConversations([]);
      setIsLoading(false);
      return;
    }
    const { data } = await supabase.rpc('list_my_conversations' as never);
    setConversations(((data ?? []) as unknown as Conversation[]).filter((c) => !c.is_archived));
    setIsLoading(false);
    // The header badge counts the same thing, so keep it in step.
    void queryClient.invalidateQueries({ queryKey: ['inbox-unread'] });
  }, [user, queryClient]);

  useEffect(() => {
    void load();
  }, [load]);

  /*
   * One channel for the whole inbox, not one per conversation. A channel per row
   * is how a list page ends up holding twenty websockets open.
   */
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`dm-inbox:${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `sender_user_id=neq.${user.id}` }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, load]);

  const openWith = useCallback(async (otherUserId: string): Promise<string | null> => {
    const { id } = await openConversationWith(otherUserId);
    if (!id) return null;
    await load();
    return id;
  }, [load]);

  const totalUnread = conversations.reduce((sum, c) => sum + (c.unread || 0), 0);

  return { conversations, isLoading, reload: load, openWith, totalUnread };
}

export function useConversation(conversationId: string | null) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const markedRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!conversationId) {
      setMessages([]);
      return;
    }
    setIsLoading(true);
    const { data } = await supabase
      .from('dm_messages' as never)
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true })
      .limit(300);
    setMessages(
      ((data ?? []) as unknown as Array<DirectMessage & { attachments?: unknown }>).map((m) => ({
        ...m,
        attachments: cleanDmAttachments(m.attachments),
      })),
    );
    setIsLoading(false);
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  /* Reading a conversation marks it read, once per open. */
  useEffect(() => {
    if (!conversationId || markedRef.current === conversationId) return;
    markedRef.current = conversationId;
    void (async () => {
      await supabase.rpc('mark_conversation_read' as never, { _conversation_id: conversationId } as never);
      void queryClient.invalidateQueries({ queryKey: ['inbox-unread'] });
    })();
  }, [conversationId, messages.length, queryClient]);

  useEffect(() => {
    if (!conversationId) return;
    const channel = supabase
      .channel(`dm:${conversationId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dm_messages', filter: `conversation_id=eq.${conversationId}` },
        () => void load(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId, load]);

  const send = useCallback(
    async (body: string, songId?: string | null, playlistId?: string | null, attachments: DmAttachment[] = []) => {
      if (!conversationId || !user) return { ok: false, error: 'Not signed in' };
      const { error } = await supabase.rpc('send_direct_message' as never, {
        _conversation_id: conversationId,
        _body: body || null,
        _song_id: songId ?? null,
        _playlist_id: playlistId ?? null,
        ...(attachments.length ? { _attachments: attachments } : {}),
      } as never);
      if (error) return { ok: false, error: error.message };
      await load();
      return { ok: true };
    },
    [conversationId, user, load],
  );

  const unsend = useCallback(async (messageId: string) => {
    const { data, error } = await supabase
      .from('dm_messages' as never)
      .update({ is_deleted: true } as never)
      .eq('id', messageId)
      .select('id');
    await load();
    if (error || !(data as unknown[] | null)?.length) throw new Error(error?.message || 'Could not unsend');
  }, [load]);

  return { messages, isLoading, send, unsend, reload: load };
}

/**
 * Block or unblock somebody. Throws when the RPC refuses (HTTP 400, RLS
 * denial, network), so a caller cannot show "Blocked" over a block that never
 * happened. Callers catch and show a failure toast.
 */
export async function blockUser(otherUserId: string, blocked = true): Promise<void> {
  const { error } = await supabase.rpc('block_user' as never, {
    _other_user_id: otherUserId,
    _blocked: blocked,
  } as never);
  if (error) {
    throw new Error(error.message || (blocked ? 'Could not block this person' : 'Could not unblock'));
  }
}

export async function unblockUser(otherUserId: string): Promise<void> {
  return blockUser(otherUserId, false);
}

/** Report a message. Throws when it was not recorded, so nobody is told "Reported" over a report that never arrived. */
export async function reportMessage(messageId: string, reportedId: string, reason: string) {
  const { data: session } = await supabase.auth.getUser();
  const uid = session?.user?.id;
  if (!uid) throw new Error('Sign in to report a message');
  const { error } = await supabase.from('message_reports' as never).insert({
    reporter_id: uid,
    message_id: messageId,
    reported_id: reportedId,
    reason: reason.slice(0, 500),
  } as never);
  if (error) throw new Error(error.message || 'Could not send the report');
}

/**
 * Send a song straight into a conversation with somebody, from anywhere.
 * Gated like any message: a fan needs the artist's coin to send one to an artist.
 */
export async function sendSongTo(otherUserId: string, songId: string, note?: string) {
  const { id: convId, error } = await openConversationWith(otherUserId);
  if (!convId) return { ok: false, error: friendlyDmError(error) };
  const { error: sendErr } = await supabase.rpc('send_direct_message' as never, {
    _conversation_id: convId,
    _body: note || null,
    _song_id: songId,
  } as never);
  return sendErr ? { ok: false, error: friendlyDmError(sendErr.message) } : { ok: true };
}
