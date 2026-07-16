const $ = (q) => document.querySelector(q);
const form = $('#generateForm');
const countInput = $('#count');
const generateButton = $('#generateButton');
const referenceInput = $('#referenceInput');
let activeJob = null;
let apiKey = sessionStorage.getItem('unee_api_key') || '';

function clampCount(value){ return Math.min(20, Math.max(1, Number.parseInt(value) || 1)); }
function updateCount(value){ countInput.value = clampCount(value); generateButton.querySelector('span').textContent = `Generate ${countInput.value} image${countInput.value == 1 ? '' : 's'}`; }
$('#minus').onclick = () => updateCount(+countInput.value - 1);
$('#plus').onclick = () => updateCount(+countInput.value + 1);
countInput.onchange = () => updateCount(countInput.value);

document.querySelectorAll('.segments').forEach(group => group.addEventListener('click', event => {
  const button = event.target.closest('button'); if(!button) return;
  group.querySelectorAll('button').forEach(b => b.classList.toggle('selected', b === button));
  form.elements[group.dataset.input].value = button.dataset.value;
}));

const settingsDialog = $('#settingsDialog');
$('#settingsButton').onclick = () => { $('#apiKey').value = apiKey; settingsDialog.showModal(); };
$('#settingsForm').addEventListener('submit', event => {
  if(event.submitter?.value === 'cancel') return;
  event.preventDefault(); apiKey = $('#apiKey').value.trim();
  if(apiKey) sessionStorage.setItem('unee_api_key', apiKey); else sessionStorage.removeItem('unee_api_key');
  $('#apiStatus').textContent = apiKey ? 'Key ready' : 'API key';
  settingsDialog.close();
});
if(apiKey) $('#apiStatus').textContent = 'Key ready';

referenceInput.onchange = () => {
  document.querySelectorAll('.ref.preview').forEach(el => el.remove());
  [...referenceInput.files].slice(0, 7).forEach(file => {
    const div = document.createElement('div'); div.className = 'ref preview';
    div.innerHTML = `<img alt="Added reference"><span>Added</span>`;
    div.querySelector('img').src = URL.createObjectURL(file);
    $('#references').insertBefore(div, $('#addRef'));
  });
  const base = document.querySelectorAll('.ref:not(.preview)').length;
  $('#refCount').textContent = `${Math.min(10, base + referenceInput.files.length)}/10`;
};

function tileClass(ratio){ return ratio === '1:1' ? 'ratio-square' : ratio === '16:9' ? 'ratio-wide' : ''; }
function showError(message){ $('#errorBox').textContent = message; $('#errorBox').classList.remove('hidden'); $('#progress').classList.add('hidden'); }

function prepareGallery(count, ratio){
  $('#empty').classList.add('hidden'); $('#gallery').classList.remove('hidden'); $('#progress').classList.remove('hidden');
  const gallery = $('#gallery'); gallery.innerHTML = '';
  for(let i=0;i<count;i++){
    const tile = document.createElement('div');
    tile.className = `tile ${tileClass(ratio)}`;
    tile.innerHTML = `<div class="placeholder"><span class="queued-icon">◷</span><b>Queued</b><span>Waiting to begin.</span></div>`;
    gallery.appendChild(tile);
  }
}

function markGenerating(index, count){
  const tile = $('#gallery').children[index];
  tile.innerHTML = `<div class="placeholder"><span class="spinner"></span><b>Generating…</b><span>Gemini is creating image ${index + 1}.</span></div>`;
  const pct = Math.round(index / count * 100);
  $('#progressText').textContent = `Generating ${index + 1} of ${count} images…`;
  $('#progressPercent').textContent = `${pct}%`;
  $('#progressBar').style.width = `${pct}%`;
}

function showImage(index, blob){
  const url = URL.createObjectURL(blob);
  const tile = $('#gallery').children[index];
  tile.innerHTML = `<img alt="Generated Unee lifestyle image ${index + 1}"><a class="download" download="unee_${String(index + 1).padStart(2,'0')}.jpg" aria-label="Download image"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"/></svg></a>`;
  tile.querySelector('img').src = url;
  tile.querySelector('a').href = url;
}

form.addEventListener('submit', async event => {
  event.preventDefault(); $('#errorBox').classList.add('hidden'); $('#downloadAll').classList.add('hidden');
  const count = clampCount(countInput.value);
  const ratio = form.elements.aspect_ratio.value;
  generateButton.disabled = true; generateButton.querySelector('span').textContent = 'Generating batch…';
  prepareGallery(count, ratio);
  $('#batchSubtitle').textContent = 'Images appear as each request completes.';
  try {
    for(let i=0;i<count;i++){
      markGenerating(i, count);
      const data = new FormData(form);
      data.set('api_key', apiKey);
      data.set('model', $('#model').value.trim());
      data.set('image_number', String(i + 1));
      const response = await fetch('/api/generate-one', {method:'POST', body:data});
      if(!response.ok){
        let message = `Generation failed with status ${response.status}.`;
        try { const body = await response.json(); message = body.error || message; } catch (_) {}
        throw new Error(message);
      }
      showImage(i, await response.blob());
      const pct = Math.round((i + 1) / count * 100);
      $('#progressPercent').textContent = `${pct}%`; $('#progressBar').style.width = `${pct}%`;
    }
    $('#progressText').textContent = `Completed ${count} images`;
    $('#batchSubtitle').textContent = 'Your images are ready. Use each download button to save them.';
    generateButton.disabled = false; generateButton.querySelector('span').textContent = 'Generate another batch';
  } catch(error){ showError(error.message); generateButton.disabled = false; updateCount(countInput.value); if(error.message.includes('API key')) settingsDialog.showModal(); }
});
updateCount(4);
