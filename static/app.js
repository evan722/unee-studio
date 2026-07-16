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
function renderJob(job){
  const ratio = form.elements.aspect_ratio.value;
  $('#empty').classList.add('hidden'); $('#gallery').classList.remove('hidden'); $('#progress').classList.remove('hidden');
  const pct = Math.round(job.completed / job.count * 100);
  $('#progressText').textContent = job.status === 'complete' ? `Completed ${job.count} images` : `Generating ${Math.min(job.completed + 1, job.count)} of ${job.count} images…`;
  $('#progressPercent').textContent = `${pct}%`; $('#progressBar').style.width = `${pct}%`;
  $('#batchSubtitle').textContent = job.status === 'complete' ? 'Your batch is ready to download.' : 'Images appear as each generation completes.';
  const gallery = $('#gallery'); gallery.innerHTML = '';
  for(let i=0;i<job.count;i++){
    const tile = document.createElement('div'); tile.className = `tile ${tileClass(ratio)}`;
    if(job.results[i]) tile.innerHTML = `<img src="/outputs/${job.id}/${job.results[i]}?v=${job.completed}" alt="Generated Unee lifestyle image ${i+1}"><a class="download" href="/outputs/${job.id}/${job.results[i]}" download aria-label="Download image"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14"/></svg></a>`;
    else if(i === job.completed && job.status === 'generating') tile.innerHTML = `<div class="placeholder"><span class="spinner"></span><b>Generating…</b><span>This image is on its way.</span></div>`;
    else tile.innerHTML = `<div class="placeholder"><span class="queued-icon">◷</span><b>Queued</b><span>Waiting to begin.</span></div>`;
    gallery.appendChild(tile);
  }
  if(job.status === 'complete') { $('#downloadAll').href = `/api/jobs/${job.id}/download`; $('#downloadAll').classList.remove('hidden'); generateButton.disabled = false; generateButton.querySelector('span').textContent = 'Generate another batch'; }
  if(job.status === 'error') { showError(job.error); generateButton.disabled = false; }
}

function showError(message){ $('#errorBox').textContent = message; $('#errorBox').classList.remove('hidden'); $('#progress').classList.add('hidden'); }
async function poll(jobId){
  try { const response = await fetch(`/api/jobs/${jobId}`); const job = await response.json(); renderJob(job); if(!['complete','error'].includes(job.status)) setTimeout(() => poll(jobId), 1800); }
  catch(error){ showError(`Could not check generation progress: ${error.message}`); generateButton.disabled = false; }
}

form.addEventListener('submit', async event => {
  event.preventDefault(); $('#errorBox').classList.add('hidden'); $('#downloadAll').classList.add('hidden');
  generateButton.disabled = true; generateButton.querySelector('span').textContent = 'Starting batch…';
  const data = new FormData(form); data.set('count', clampCount(countInput.value)); data.set('api_key', apiKey); data.set('model', $('#model').value.trim()); data.set('delay', $('#delay').value);
  try {
    const response = await fetch('/api/generate', {method:'POST', body:data}); const body = await response.json();
    if(!response.ok) throw new Error(body.error || 'Could not start generation.');
    activeJob = body.id; renderJob(body); poll(activeJob);
  } catch(error){ showError(error.message); generateButton.disabled = false; updateCount(countInput.value); if(error.message.includes('API key')) settingsDialog.showModal(); }
});
updateCount(4);

