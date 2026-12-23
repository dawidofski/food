/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Archivo Variable"', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Aubergine, from its bloom to its skin. It takes the place of Tailwind's slate, so every neutral follows it.
        slate: {
          50: '#F7F5F8', 100: '#EFEBF1', 200: '#E1DBE5', 300: '#CDC4D3', 400: '#978AA1', 500: '#83768D',
          600: '#65586F', 700: '#4E4258', 800: '#3D3149', 900: '#271C30', 950: '#1B1322',
        },
        // The one hue for "how much". Violet beside the neutrals, never a meal's colour.
        sky: {
          50: '#F7F0FA', 200: '#DFC9EA', 300: '#CFAEE0', 400: '#BE97D4', 500: '#A878C4', 700: '#7A4A94', 900: '#4A2A5C', 950: '#2B1737',
        },
        // What can be pressed to do something.
        yolk: { 300: '#F8CD6E', 400: '#F5BC42', 500: '#E3A41F' },
        ink: '#271C30',
        // The enamel of a kitchen scale: the page behind the cards in the light theme.
        enamel: '#EBF0EB',
        // One colour a meal, wherever a meal is drawn. Checked for colour blindness on both surfaces; a name is always beside it.
        breakfast: 'var(--breakfast)',
        lunch: 'var(--lunch)',
        dinner: 'var(--dinner)',
        snack: 'var(--snack)',
      },
    },
  },
  plugins: [],
};
