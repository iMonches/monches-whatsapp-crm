/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#080b0a',
          900: '#0c100f',
          850: '#111615',
          800: '#161c1a',
          750: '#1b2320',
          700: '#222b28',
          600: '#2c3834',
          500: '#46544f',
          400: '#6f807a',
          300: '#9baba5',
          200: '#c7d2ce',
          100: '#e8eeeb',
        },
        brand: {
          50: '#ecfdf3',
          100: '#d1fae0',
          200: '#a7f3c4',
          300: '#6ee7a3',
          400: '#34d380',
          500: '#16b866',
          600: '#0c9553',
          700: '#0b7645',
          800: '#0c5d39',
          900: '#0a4c30',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 12px 40px -18px rgba(0,0,0,.65)',
        glow: '0 0 0 1px rgba(52,211,128,.18), 0 12px 40px -16px rgba(22,184,102,.35)',
      },
      keyframes: {
        'fade-up': { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'pulse-soft': { '0%, 100%': { opacity: '1' }, '50%': { opacity: '.55' } },
      },
      animation: {
        'fade-up': 'fade-up .35s cubic-bezier(.2,.8,.2,1) both',
        'fade-in': 'fade-in .25s ease both',
        'pulse-soft': 'pulse-soft 1.8s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
