import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F4F7F2',
        field: '#FFFFFF',
        ink: '#0F1F17',
        muted: '#5A6B60',
        rule: '#D4DCD5',
        accent: {
          DEFAULT: '#14532D',
          hover: '#0F3D22',
          soft: '#DBE9DE',
        },
        // Errors and warnings. Long used as `text-error` in admin pages
        // before it existed here, so those rendered in plain ink.
        error: '#9B1C1C',
      },
      fontFamily: {
        serif: ['"Computer Modern Serif"', '"Latin Modern Roman"', 'Georgia', 'serif'],
        sans: ['"Computer Modern Sans"', '"CMU Sans Serif"', 'system-ui', 'sans-serif'],
        mono: [
          '"Computer Modern Typewriter"',
          '"Latin Modern Mono"',
          'ui-monospace',
          'monospace',
        ],
      },
      borderRadius: {
        DEFAULT: '4px',
        sm: '2px',
      },
      letterSpacing: {
        smallcaps: '0.08em',
      },
    },
  },
  plugins: [],
};

export default config;
