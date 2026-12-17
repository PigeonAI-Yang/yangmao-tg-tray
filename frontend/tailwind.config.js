/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // macOS dark system palette
        mac: {
          blue: '#0A84FF',
          bluebright: '#6DA9FF',
          selectblue: '#0065D0',
          red: '#FF453A',
          redtext: '#FF6961',
          green: '#30D158',
          orange: '#FF9F0A',
          yellow: '#FFD60A',
          purple: '#BF5AF2',
          pink: '#FF375F',
          teal: '#64D2FF',
          indigo: '#7D7AFF',
          gray: '#98989F',
        },
        // label hierarchy (dark)
        label: {
          primary: '#F2F2F7',
          secondary: '#ABABB5',
          tertiary: '#8F8F9A',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"SF Pro Display"',
          '"Segoe UI Variable"',
          '"Segoe UI"',
          '"Inter Variable"',
          'Inter',
          'system-ui',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
        ],
        mono: ['"SF Mono"', 'ui-monospace', '"Cascadia Code"', 'Consolas', 'monospace'],
      },
      transitionTimingFunction: {
        'mac-out': 'cubic-bezier(0.25, 0.1, 0.25, 1)',
        'mac-spring': 'cubic-bezier(0.34, 1.4, 0.44, 1)',
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
