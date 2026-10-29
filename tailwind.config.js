/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        app: {
          bg: '#070A12',
          surface: '#0C111C',
          elevated: '#111827',
          hover: '#172033',
          active: '#151D30',
          border: '#202B40',
        },
        text: {
          primary: '#F5F7FF',
          secondary: '#94A3B8',
          muted: '#64748B',
          disabled: '#475569',
        },
        brand: {
          cyan: '#00D4FF',
          violet: '#8B5CF6',
          indigo: '#6366F1',
        },
        status: {
          healthy: '#34D399',
          warning: '#FBBF24',
          critical: '#FB4D6A',
          info: '#38BDF8',
        },
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'Consolas', 'monospace'],
      },
      animation: {
        'pulse-fast': 'pulse 1.2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in': 'fadeIn 0.2s ease-in-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        }
      }
    },
  },
  plugins: [],
}
