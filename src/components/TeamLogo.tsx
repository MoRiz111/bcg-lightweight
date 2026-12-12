import { useEffect, useState } from 'react';

interface TeamLogoProps {
  teamId?: string;
  shortName?: string;
  size?: 'sm' | 'md' | 'lg';
}

const TEAM_PALETTES: Record<
  string,
  { bg: string; ring: string; text: string }
> = {
  // International Teams
  team_ind: { bg: '#1d4ed8', ring: '#f97316', text: '#ffffff' },
  team_nz: { bg: '#0f172a', ring: '#94a3b8', text: '#ffffff' },
  team_aus: { bg: '#eab308', ring: '#15803d', text: '#052e16' },
  team_eng: { bg: '#1e3a8a', ring: '#ef4444', text: '#ffffff' },
  team_sa: { bg: '#15803d', ring: '#eab308', text: '#fef08a' },
  team_wi: { bg: '#7f1d1d', ring: '#f59e0b', text: '#fef3c7' },
  team_pak: { bg: '#166534', ring: '#86efac', text: '#ffffff' },
  team_sl: { bg: '#1e40af', ring: '#eab308', text: '#fde047' },
  team_afg: { bg: '#1d4ed8', ring: '#dc2626', text: '#ffffff' },
  team_ban: { bg: '#065f46', ring: '#dc2626', text: '#ffffff' },
  team_ire: { bg: '#16a34a', ring: '#ffffff', text: '#ffffff' },
  team_zim: { bg: '#dc2626', ring: '#eab308', text: '#fef08a' },

  // IPL Franchises
  ipl_rcb: { bg: '#b91c1c', ring: '#eab308', text: '#fde047' },
  ipl_gt: { bg: '#1e293b', ring: '#38bdf8', text: '#facc15' },
  ipl_csk: { bg: '#facc15', ring: '#2563eb', text: '#1e3a8a' },
  ipl_mi: { bg: '#1d4ed8', ring: '#f59e0b', text: '#ffffff' },
  ipl_kkr: { bg: '#4c1d95', ring: '#f59e0b', text: '#fde047' },
  ipl_srh: { bg: '#ea580c', ring: '#111827', text: '#ffffff' },
  ipl_rr: { bg: '#db2777', ring: '#1d4ed8', text: '#ffffff' },
  ipl_dc: { bg: '#1d4ed8', ring: '#dc2626', text: '#ffffff' },
  ipl_pbks: { bg: '#dc2626', ring: '#cbd5e1', text: '#ffffff' },
  ipl_lsg: { bg: '#0284c7', ring: '#f97316', text: '#ffffff' },
};

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export function TeamLogo({
  teamId = '',
  shortName = 'TM',
  size = 'md',
}: TeamLogoProps) {
  const [extIndex, setExtIndex] = useState(0);

  useEffect(() => {
    setExtIndex(0);
  }, [teamId]);

  const dims =
    size === 'sm'
      ? 'w-6 h-6 text-[9px]'
      : size === 'lg'
      ? 'w-11 h-11 text-xs'
      : 'w-8 h-8 text-[10px]';

  const label = shortName.slice(0, 4).toUpperCase();

  if (teamId && extIndex < EXTENSIONS.length) {
    const currentExt = EXTENSIONS[extIndex];
    return (
      <img
        src={`/logos/${teamId}.${currentExt}`}
        alt={label}
        title={label}
        onError={() => setExtIndex((prev) => prev + 1)}
        className={`inline-block rounded-full object-cover bg-white shrink-0 select-none shadow-sm border border-slate-700 ${dims}`}
      />
    );
  }

  const palette = TEAM_PALETTES[teamId] ?? {
    bg: '#334155',
    ring: '#10b981',
    text: '#ffffff',
  };

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full font-extrabold tracking-tighter shrink-0 select-none shadow-sm ${dims}`}
      style={{
        backgroundColor: palette.bg,
        color: palette.text,
        border: `2px solid ${palette.ring}`,
      }}
      title={label}
    >
      {label}
    </span>
  );
}