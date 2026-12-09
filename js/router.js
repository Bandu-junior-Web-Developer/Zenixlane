const pages = new Set(['home', 'academic', 'study', 'notes', 'finance', 'goals', 'career', 'notifications', 'settings']);

export function initRouter(onNavigate) {
  const navigate = () => {
    const requested = location.hash.slice(1) || 'home';
    const page = pages.has(requested) ? requested : 'home';
    document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.page === page));
    document.querySelector('#crumb').textContent = page === 'goals' ? 'Goals & habits' : page[0].toUpperCase() + page.slice(1);
    document.querySelectorAll('.welcome-row, .hero-card, .main-area > .content > .section-heading, .main-area > .content > .metric-grid, .main-area > .content > .lower-grid, .academic-summary').forEach(element => { element.hidden = page !== 'home'; });
    onNavigate(page);
  };
  window.addEventListener('hashchange', navigate);
  navigate();
}
