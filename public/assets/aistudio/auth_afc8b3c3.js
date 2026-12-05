// ChatRoom · fase 2: cuentas y perfiles con Supabase (Auth + Postgres + Storage).
(() => {
  const $ = s => document.querySelector(s);
  const cfg = window.CHATROOM_CONFIG || {};
  const authEl = $('#auth'), appEl = $('#app'), amsg = $('#auth-msg'), pmsg = $('#profile-msg');
  const say = (el, text, kind = '') => { el.textContent = text; el.className = 'alert ' + kind; };

  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || !window.supabase) {
    authEl.querySelectorAll('.seg,form').forEach(e => e.hidden = true);
    authEl.hidden = false;
    say(amsg, 'Falta configurar Supabase. Completa js/config.js siguiendo el README.', 'err');
    return;
  }

  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  let profile = null, uid = null;
  window.ChatRoomAuth = { sb, get profile() { return profile; } }; // para las siguientes fases

  const ERR = {
    invalid_credentials: 'Correo o contraseña incorrectos.',
    email_not_confirmed: 'Confirma tu correo antes de iniciar sesión.',
    user_already_exists: 'Ya existe una cuenta con ese correo.',
    weak_password: 'La contraseña es demasiado débil.',
    over_request_rate_limit: 'Demasiados intentos. Espera un momento.',
    over_email_send_rate_limit: 'Se enviaron demasiados correos. Espera un momento.'
  };
  const fail = e => (e.code && ERR[e.code]) ||
    (/Database error saving/i.test(e.message) ? 'Ese nombre de usuario no está disponible.' :
     /fetch|network/i.test(e.message) ? 'Sin conexión. Inténtalo de nuevo.' :
     'No se pudo completar la acción. Inténtalo de nuevo.');
  const busy = async (form, fn) => {
    const b = form.querySelector('.btn'); b.disabled = true;
    try { await fn(); } finally { b.disabled = false; }
  };

  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b));
    $('#f-login').hidden = b.dataset.tab !== 'login';
    $('#f-signup').hidden = b.dataset.tab !== 'signup';
    say(amsg, '');
  });

  $('#f-login').onsubmit = e => {
    e.preventDefault(); const f = e.target;
    busy(f, async () => {
      const email = f.email.value.trim(), password = f.password.value;
      if (!email || !password) return say(amsg, 'Escribe tu correo y tu contraseña.', 'err');
      const { error } = await sb.auth.signInWithPassword({ email, password });
      say(amsg, error ? fail(error) : '', 'err');
    });
  };

  $('#f-signup').onsubmit = e => {
    e.preventDefault(); const f = e.target;
    busy(f, async () => {
      const username = f.username.value.trim(), email = f.email.value.trim(), password = f.password.value;
      if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return say(amsg, 'El usuario debe tener de 3 a 20 letras, números o guion bajo.', 'err');
      if (!/^\S+@\S+\.\S+$/.test(email)) return say(amsg, 'Escribe un correo válido.', 'err');
      if (password.length < 8) return say(amsg, 'La contraseña debe tener al menos 8 caracteres.', 'err');
      const free = await sb.rpc('username_available', { u: username });
      if (free.error) return say(amsg, fail(free.error), 'err');
      if (!free.data) return say(amsg, 'Ese nombre de usuario ya está en uso.', 'err');
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username } } });
      if (error) return say(amsg, fail(error), 'err');
      if (!data.session) say(amsg, 'Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.', 'ok');
    });
  };

  function renderProfile() {
    const av = $('#me-av'); av.textContent = '';
    if (profile.avatar_url) { const img = new Image(); img.alt = ''; img.src = profile.avatar_url; av.append(img); }
    else av.textContent = (profile.display_name || profile.username).charAt(0).toUpperCase();
    $('#me-name').textContent = profile.display_name;
    $('#me-user').textContent = '@' + profile.username;
    $('#me-since').textContent = 'Miembro desde ' + new Date(profile.created_at).toLocaleDateString('es', { year: 'numeric', month: 'long', day: 'numeric' });
    const f = $('#f-profile'); f.display_name.value = profile.display_name; f.bio.value = profile.bio;
  }

  async function save(patch) {
    const { data, error } = await sb.from('profiles').update(patch).eq('id', uid).select().single();
    if (error) { say(pmsg, 'No se pudo guardar. Inténtalo de nuevo.', 'err'); return false; }
    profile = data; renderProfile(); return true;
  }

  $('#f-profile').onsubmit = e => {
    e.preventDefault(); const f = e.target;
    busy(f, async () => {
      const display_name = f.display_name.value.trim(), bio = f.bio.value.trim();
      if (!display_name || display_name.length > 40) return say(pmsg, 'El nombre visible debe tener entre 1 y 40 caracteres.', 'err');
      if (bio.length > 160) return say(pmsg, 'La biografía admite hasta 160 caracteres.', 'err');
      if (await save({ display_name, bio })) say(pmsg, 'Perfil guardado.', 'ok');
    });
  };

  $('#pick').onclick = () => $('#avatar-file').click();
  $('#avatar-file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return say(pmsg, 'Usa una imagen JPG, PNG o WebP.', 'err');
    if (file.size > 2 * 1024 * 1024) return say(pmsg, 'La imagen no puede pesar más de 2 MB.', 'err');
    say(pmsg, 'Subiendo foto…');
    const path = `${uid}/avatar`;
    const up = await sb.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) return say(pmsg, 'No se pudo subir la foto.', 'err');
    const url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now();
    if (await save({ avatar_url: url })) say(pmsg, 'Foto actualizada.', 'ok');
  };

  $('#logout').onclick = async () => {
    await sb.auth.signOut();
    $('#f-login').reset(); say(pmsg, ''); say(amsg, '');
    if (typeof go === 'function') go('chats');
  };

  async function apply(session) {
    if (!session) { uid = profile = null; appEl.hidden = true; authEl.hidden = false; return; }
    if (session.user.id === uid) return;
    uid = session.user.id;
    const { data, error } = await sb.from('profiles').select('*').eq('id', uid).single();
    if (error) { uid = null; say(amsg, 'No se pudo cargar tu perfil. Inténtalo de nuevo.', 'err'); await sb.auth.signOut(); return; }
    profile = data; renderProfile();
    authEl.hidden = true; appEl.hidden = false;
  }
  // La sesión se guarda y se renueva sola; este evento también se dispara al abrir la página.
  sb.auth.onAuthStateChange((_event, session) => setTimeout(() => apply(session), 0));
})();
