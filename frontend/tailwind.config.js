/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#0b0d10',
          900: '#101318',
          850: '#151a21',
          800: '#1a2029',
          700: '#242c38',
          600: '#323d4d',
        },
        accent: {
          DEFAULT: '#5b8dd9',
          bright: '#7aa5e8',
          dim: '#3a5a8c',
        },
        ok: '#4ec98e',
        warn: '#e8b450',
        bad: '#e86a6a',
      },
      fontFamily: {
        sans: ['"Segoe UI"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
