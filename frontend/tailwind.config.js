/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      screens: {
        // Custom breakpoint for the Navbar's nav-item text labels: the
        // default 2xl (1536px) isn't enough headroom once every optional
        // feature is on for an admin in French — measured via Playwright,
        // labels only fit cleanly from ~1680px up (see Navbar.tsx).
        '3xl': '1680px',
        // Very wide screens (1440p at 100%, ultrawides up to 5120×2160 in the
        // crew): pages that tile cards add columns here instead of leaving a
        // 1600px strip in the middle (Profile.tsx).
        '4xl': '2400px',
        '5xl': '3200px',
      },
      colors: {
        background: '#0A0A0A',
        foreground: '#FAFAFA',
        muted: '#1A1A1A',
        // #737373 until 1.4.1: 4.2:1 on the page, 3.7:1 in inputs (below WCAG
        // AA), flagged by the crew at the October 2026 LAN. #909090 is 6.2:1 on
        // the page and 5.45:1 on bg-muted, still clearly a step below foreground.
        'muted-foreground': '#909090',
        accent: '#FF3D00',
        'accent-foreground': '#0A0A0A',
        border: '#262626',
        input: '#1A1A1A',
        card: '#0F0F0F',
        'card-foreground': '#FAFAFA',
        'border-hover': '#404040',
      },
      fontFamily: {
        sans: ['"Inter Tight"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Fira Code"', 'monospace'],
        display: ['"Playfair Display"', 'Georgia', 'serif'],
      },
      letterSpacing: {
        tighter: '-0.06em',
        tight: '-0.04em',
        normal: '-0.01em',
        wide: '0.05em',
        wider: '0.1em',
        widest: '0.2em',
      },
      lineHeight: {
        none: '1',
        tight: '1.1',
        snug: '1.25',
        normal: '1.6',
        relaxed: '1.75',
      },
      borderRadius: {
        none: '0px',
        DEFAULT: '0px',
        sm: '0px',
        md: '0px',
        lg: '0px',
        xl: '0px',
        '2xl': '0px',
        full: '9999px',
      },
      fontSize: {
        '8xl': ['8rem', { lineHeight: '1' }],
        '9xl': ['10rem', { lineHeight: '1' }],
      },
      keyframes: {
        // Online-presence indicator: a gentle green glow that breathes,
        // instead of a hard flash. rgb(34,197,94) == Tailwind green-500.
        'online-pulse': {
          '0%, 100%': { boxShadow: '0 0 4px 1px rgba(34,197,94,0.55)', opacity: '0.9' },
          '50%': { boxShadow: '0 0 8px 3px rgba(34,197,94,0.95)', opacity: '1' },
        },
        // Toast entrance (ToastContext.tsx) — no animation plugin in this
        // project, so this is a small hand-rolled equivalent of
        // tailwindcss-animate's fade-in + slide-in-from-bottom.
        'toast-in': {
          '0%': { opacity: '0', transform: 'translateY(0.5rem)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        // A piece taken on the duel board (ChessBoard.tsx): a ring that opens
        // and a few sparks thrown out along --x/--y. Not drawn at all when
        // the device asks for reduced motion.
        'chess-burst': {
          to: { transform: 'scale(1.7)', opacity: '0' },
        },
        // Games › What do we play? › Pick randomly (GameDraw.tsx): the reel's
        // window flares once when it stops on the game drawn.
        'draw-land': {
          '0%': { boxShadow: '0 0 0 0 rgba(255, 61, 0, 0.65)' },
          '100%': { boxShadow: '0 0 0 18px rgba(255, 61, 0, 0)' },
        },
        'draw-fade': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'chess-spark': {
          to: { transform: 'translate(var(--x), var(--y))', opacity: '0' },
        },
      },
      animation: {
        'online-pulse': 'online-pulse 2.4s ease-in-out infinite',
        'toast-in': 'toast-in 0.2s ease-out',
        'chess-burst': 'chess-burst 0.45s ease-out forwards',
        'chess-spark': 'chess-spark 0.45s ease-out forwards',
        'draw-land': 'draw-land 0.7s ease-out',
        'draw-fade': 'draw-fade 0.4s ease-out both',
      },
    },
  },
  plugins: [],
}
