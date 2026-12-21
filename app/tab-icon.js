const icon = document.getElementById('tab-icon');
const darkIcon = document.getElementById('tab-icon-dark');
const lightUrl = icon.href;
const darkUrl = darkIcon.href;
const darkMode = matchMedia('(prefers-color-scheme: dark)');

function updateIcon() {
  icon.href = darkMode.matches ? darkUrl : lightUrl;
}

updateIcon();
darkIcon.remove();
darkMode.addEventListener('change', updateIcon);
