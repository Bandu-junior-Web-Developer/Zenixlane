const pages = new Set(['home', 'academic', 'study', 'notes', 'finance', 'goals', 'career', 'calendar', 'notifications', 'settings']);

export function initRouter(onNavigate) {
  let currentPage = null;
  const navigate = () => {
    const requested = location.hash.slice(1) || 'home';
    const page = pages.has(requested) ? requested : 'home';
    document.querySelectorAll('.nav-item, .bottom-nav-item[data-page]').forEach(item => item.classList.toggle('active', item.dataset.page === page));
    document.querySelector('#bottom-more')?.classList.toggle('active', !['home', 'academic', 'study'].includes(page));
    document.querySelector('#crumb').textContent = page === 'goals' ? 'Goals and habits' : page === 'notes' ? 'Notes' : page[0].toUpperCase() + page.slice(1);
    const calendar = document.querySelector('#calendar-view');
    if (calendar) calendar.hidden = page !== 'calendar';
    const goalsDashboard = document.querySelector('#goals-dashboard');
    if (goalsDashboard) goalsDashboard.hidden = page !== 'goals';
    if (page === 'calendar') window.dispatchEvent(new Event('calendar-route'));
    document.querySelectorAll('#app-content > .welcome-row, #app-content > .home-only, #app-content > .hero-card, #app-content > .section-heading, #app-content > .metric-grid, #app-content > .lower-grid, #app-content > .academic-summary').forEach(element => { element.hidden = page !== 'home'; });
    onNavigate(page);
    if (currentPage && currentPage !== page) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    currentPage = page;
  };
  window.addEventListener('hashchange', navigate);
  navigate();
}
