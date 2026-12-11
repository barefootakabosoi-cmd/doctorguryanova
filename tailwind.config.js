/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        cream: '#FAF9F6',
        charcoal: '#1A1A1A',
        porcelain: '#F4F7F6',
        pine: '#173F3A',
        spruce: '#28665D',
        sage: '#DDEAE5',
        ink: '#172321',
        gold: {
          DEFAULT: '#C5A059',
          dark: '#A6841F',
          light: '#E5D5A8'
        },
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'Arial', 'sans-serif'],
        serif: ['Georgia', '"Times New Roman"', 'serif'],
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
