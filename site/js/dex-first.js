// Runs before the data is here: picture and ticker stand in their place in the first moment, so the logo can glide in from the main screen.
{
  const at = /^\/[cx]\/(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})/i.exec(location.pathname)?.[1],
    mint = at && /^0x/i.test(at) ? at.toLowerCase() : at,
    logo = document.getElementById('logo'),
    name = document.getElementById('name'),
    word = document.title.replace(/ on UNPAID$/, '');
  const told = document.querySelector('meta[name="coin:img"]')?.content; // the server may say which picture; empty = this coin has none
  if (word !== 'UNPAID') name.textContent = word;
  document.body.classList.toggle('offsol', /^0x/.test(mint || '')); // a coin from another chain: fewer things on this page
  if (mint) document.getElementById('addr').textContent = `${mint.slice(0, 4)}…${mint.slice(-4)}`;
  if (mint && told !== '') {
    const i = new Image(56, 56),
      box = document.createElement('span');
    i.alt = '';
    i.fetchPriority = 'high';
    i.onerror = () => i.remove();
    i.src = told || `/img/c/${mint}.webp`;
    box.className = 'coin-img';
    box.append(i);
    logo.append(box);
  }
}
