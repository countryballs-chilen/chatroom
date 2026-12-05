// ChatRoom · etapa 1: navegación, tema y estructura de la interfaz.
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const app = $('#app');

const VIEWS = {
  chats:   { t: 'Chats',    ph: 'Buscar conversaciones',     i: 'chat',    h: 'Aún no tienes conversaciones', p: 'Tus chats aparecerán aquí cuando conectemos las cuentas.' },
  groups:  { t: 'Grupos',   ph: 'Buscar en tus grupos',      i: 'users',   h: 'Aún no tienes grupos',        p: 'Aquí verás los grupos públicos y privados a los que pertenezcas.' },
  explore: { t: 'Explorar', ph: 'Buscar grupos por nombre',  i: 'compass', h: 'Todavía no hay grupos públicos', p: 'Los grupos públicos aparecerán aquí cuando conectemos la base de datos.' },
  profile: { t: 'Perfil y ajustes' }
};

function go(view) {
  const v = VIEWS[view], profile = view === 'profile';
  app.dataset.view = view;
  app.classList.remove('open');
  $$('[data-go]').forEach(b => {
    const on = b.dataset.go === view;
    b.classList.toggle('on', on);
    on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  });
  $('#title').textContent = v.t;
  $('.search').hidden = $('#items').hidden = profile;
  $('#settings').hidden = !profile;
  if (!profile) {
    $('#q').placeholder = v.ph;
    $('#items').innerHTML = `<div class="empty"><svg class="i"><use href="#i-${v.i}"/></svg><h3>${v.h}</h3><p>${v.p}</p></div>`;
  }
}

function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('chatroom-theme', t); } catch (e) {}
  $('meta[name=theme-color]').content = t === 'dark' ? '#090d1a' : '#eff1f7';
  $$('[data-theme-set]').forEach(b => b.classList.toggle('on', b.dataset.themeSet === t));
}

// Ganchos para la etapa 2: abrir/cerrar el panel de conversación (en móvil ocupa toda la pantalla).
window.ChatRoomUI = {
  openChat(title, sub = '') {
    $('#ptitle').textContent = title;
    $('#psub').textContent = sub;
    $('#pav').textContent = title.trim().charAt(0).toUpperCase();
    $('#phead').hidden = false;
    app.classList.add('open');
  },
  closeChat() { app.classList.remove('open'); }
};

$$('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
$$('[data-theme-set]').forEach(b => b.addEventListener('click', () => setTheme(b.dataset.themeSet)));
$('#theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#back').addEventListener('click', () => ChatRoomUI.closeChat());

setTheme(document.documentElement.dataset.theme);
go('chats');
