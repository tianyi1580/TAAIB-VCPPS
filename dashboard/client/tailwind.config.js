/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{vue,js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        'primary': '#1E293B',
        'secondary': '#334155',
        'accent': '#3B82F6',
        'orange':'#FF720D'
      }
    },
  },
  plugins: [],
}
