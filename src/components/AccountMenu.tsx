import { useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Bug, ChevronRight, Disc3, Download, Gift, Globe2, Info, Lightbulb, LogOut, Mic2, Sparkles, Swords, Users, Wallet,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';
import { useProfilePath } from '@/hooks/useProfilePath';
import { useUserPoints } from '@/hooks/useUserPoints';
import { useProfilePictures } from '@/hooks/useProfilePictures';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { PoweredByZao } from '@/components/PoweredByZao';
import { cn } from '@/lib/utils';

/** The signed-in person's name and face, for the menu and the button that opens it. */
export function useMyFace() {
  const { user, audienceProfile } = useAuth();
  const faces = useProfilePictures([user?.id]);
  const face = user?.id ? faces[user.id] : undefined;
  const name =
    audienceProfile?.display_name || audienceProfile?.profile_name || face?.name || audienceProfile?.username || 'Your profile';
  const picture = audienceProfile?.profile_picture_url || audienceProfile?.avatar_url || face?.avatar || null;
  return { name, picture };
}

export function MyAvatar({ className }: { className?: string }) {
  const { name, picture } = useMyFace();
  return (
    <Avatar className={className}>
      {picture && <AvatarImage src={picture} alt="" className="object-cover" />}
      <AvatarFallback className="bg-secondary text-sm font-semibold text-foreground">
        {name.charAt(0).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

/**
 * Everything that is about you or about the app, in one list.
 *
 * The phone sheet and the desktop menu both draw this, so the two can never
 * disagree again on what is in them, what it is called or which icon it wears.
 * Places to go for music and people are not repeated here: those are the
 * bottom bar's job on a phone and the side rail's on a desktop.
 */
export function AccountMenu({
  onClose,
  onInvite,
  onSuggest,
  onReport,
  showMosha,
}: {
  onClose: () => void;
  onInvite: () => void;
  onSuggest: () => void;
  onReport: () => void;
  /** Desktop only. On a phone Mo$ha is already in the bottom bar. */
  showMosha?: boolean;
}) {
  const { user, isArtist, signOut } = useAuth();
  const { lifetimePoints, streak } = useUserPoints();
  const { name } = useMyFace();
  const profilePath = useProfilePath();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [leaving, setLeaving] = useState(false);

  const go = (path: string) => {
    onClose();
    navigate(path);
  };
  const run = (action: () => void) => {
    onClose();
    action();
  };
  const row = (icon: LucideIcon, label: string, path: string) => (
    <Row icon={icon} label={label} active={pathname === path} onClick={() => go(path)} />
  );

  return (
    <div className="p-2">
      {user ? (
        <button
          type="button"
          onClick={() => go(profilePath)}
          className="flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MyAvatar className="h-11 w-11" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-foreground">{name}</span>
            <span className="block truncate text-xs tabular-nums text-muted-foreground">
              {lifetimePoints.toLocaleString()} points · {streak} day streak
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => go('/auth')}
          className="flex h-11 w-full items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90"
        >
          Join or sign in
        </button>
      )}

      <Section>
        {user && row(Mic2, isArtist ? 'Studio' : 'Become an artist', '/studio')}
        {user && row(Wallet, 'Wallet', '/wallet')}
        {!user && row(Users, 'Artists', '/artists')}
        {!user && row(Swords, 'WaveWarz Africa', '/wavewarz-africa')}
        {row(Globe2, 'Artist Worlds', '/worlds')}
        {user && showMosha && row(Disc3, 'DJ Shuffle', '/dj-shuffle')}
        {user && showMosha && (
          <Row
            icon={Sparkles}
            label="Ask Mo$ha"
            onClick={() => run(() => window.dispatchEvent(new CustomEvent('songchainn:open-mosha')))}
          />
        )}
      </Section>

      <Section>
        {user && <Row icon={Gift} label="Invite friends" onClick={() => run(onInvite)} />}
        {row(Download, 'Install the app', '/install')}
        {row(Info, 'About $ongChainn', '/about')}
        {user && <Row icon={Lightbulb} label="Suggest an improvement" onClick={() => run(onSuggest)} />}
        {user && <Row icon={Bug} label="Report a bug" onClick={() => run(onReport)} />}
      </Section>

      {user && (
        <Section>
          <Row
            icon={LogOut}
            label={leaving ? 'Signing out...' : 'Sign out'}
            disabled={leaving}
            onClick={async () => {
              setLeaving(true);
              try {
                await signOut();
                onClose();
                toast.success('Signed out');
              } catch {
                toast.error('Could not sign you out. Try again.');
              } finally {
                setLeaving(false);
              }
            }}
          />
        </Section>
      )}

      <div className="mt-2 border-t border-border/60 pt-1">
        <PoweredByZao />
      </div>
    </div>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <div className="mt-2 border-t border-border/60 pt-2">{children}</div>;
}

function Row({
  icon: Icon,
  label,
  onClick,
  active,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-11 w-full items-center gap-3.5 rounded-lg px-2.5 text-left text-[15px] font-medium transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 lg:min-h-9 lg:text-sm',
        active ? 'bg-muted/60 text-foreground' : 'text-foreground/90',
      )}
    >
      <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </button>
  );
}
