// Reloading keeps the address asked for, including the #token of an invite or reset link.
const button = document.getElementById('retry');
button.addEventListener('click', () => {
  // A weak signal can take a few seconds to fail again: show that the tap was taken.
  button.disabled = true;
  button.textContent = 'Sinusubukan ulit…';
  window.location.reload();
});
// A page brought back by Back or Forward must not keep a busy button.
window.addEventListener('pageshow', () => {
  button.disabled = false;
  button.textContent = 'Try again';
});
