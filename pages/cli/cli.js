const filter = document.querySelector('#filter')
const links = [...document.querySelectorAll('aside nav a')]
const sections = [...document.querySelectorAll('#entries section')]
function showMatches() {
  const term = filter.value.trim().toLowerCase()
  for (const link of links) {
    const section = document.getElementById(link.hash.slice(1))
    link.hidden = !section.textContent.toLowerCase().includes(term)
  }
  document.querySelector('#empty').hidden = links.some(link => !link.hidden)
}
filter.addEventListener('input',showMatches)
filter.addEventListener('keydown',event => {
  if (event.key === 'Enter') links.find(link => !link.hidden)?.click()
  if (event.key === 'Escape') {
    filter.value = ''
    showMatches()
  }
})
function highlight() {
  const active = sections.filter(section => section.getBoundingClientRect().top <= 90).pop() || sections[0]
  for (const link of links) {
    if (link.hash === '#' + active.id) link.setAttribute('aria-current','location')
    else link.removeAttribute('aria-current')
  }
}
window.addEventListener('scroll',highlight,{passive:true})
highlight()

for (const code of document.querySelectorAll('pre code')) {
  const button = document.createElement('button')
  button.textContent = 'Copy'
  button.setAttribute('aria-label','Copy ' + code.textContent)
  button.addEventListener('click',async () => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      button.textContent = 'Copied'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(code)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
      button.textContent = 'Selected'
    }
    setTimeout(() => { button.textContent = 'Copy' },1800)
  })
  code.after(button)
}
