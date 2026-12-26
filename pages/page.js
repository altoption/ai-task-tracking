const captions = {
  home: 'Spot a stalled issue, a failing check and a question from an agent in one view.',
  project: 'See how work is grouped by status and which steps belong to each epic.',
  issue: 'Read the issue history and add your decision where the next agent will find it.'
}
const tabs = document.querySelectorAll('[data-view]')
const screenshot = document.querySelector('figure img')
for (const tab of tabs) {
  tab.onclick = () => {
    const view = tab.dataset.view
    for (const item of tabs) item.setAttribute('aria-pressed', String(item === tab))
    screenshot.src = view + '.png'
    screenshot.parentElement.href = screenshot.src
    screenshot.alt = tab.textContent + ' in AI Task Tracking'
    document.querySelector('figcaption').textContent = captions[view]
  }
}

const copy = document.querySelector('#copy')
copy.onclick = async () => {
  const command = document.querySelector('#cmd')
  try {
    await navigator.clipboard.writeText(command.textContent)
    copy.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(command)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    copy.textContent = 'Selected — copy manually'
  }
  setTimeout(() => { copy.textContent = 'Copy command' }, 2500)
}
