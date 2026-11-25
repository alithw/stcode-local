/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
      colors: {
        canvas: {
          light: '#FBFBFC',
          dark: '#0D1117',
        },
        surface: {
          light: '#FFFFFF',
          dark: '#161B22',
        },
        recessed: {
          light: '#F4F5F7',
          dark: '#1C2128',
        },
        accent: {
          DEFAULT: '#2563EB',
          hover: '#1D4ED8',
          deep: '#1E40AF',
          soft: '#EFF6FF',
        },
      },
      boxShadow: {
        hairline: '0 1px 2px rgba(15, 23, 42, 0.04)',
        book: '0 4px 6px -1px rgba(15, 23, 42, 0.08), 0 10px 18px -4px rgba(15, 23, 42, 0.09), -2px 0 4px rgba(15, 23, 42, 0.05)',
        bookDark: '0 4px 8px -1px rgba(0, 0, 0, 0.35), 0 12px 20px -4px rgba(0, 0, 0, 0.4), -2px 0 4px rgba(0, 0, 0, 0.25)',
      },
    },
  },
  plugins: [],
};
