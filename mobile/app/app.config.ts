export default defineAppConfig({
  ui: {
    colors: {
      primary: 'teal',
      neutral: 'zinc',
    },
    button: {
      slots: { base: 'transition-[background-color,color,transform] duration-150 active:scale-[0.98]' },
    },
  },
})
