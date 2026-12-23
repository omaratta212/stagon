(() => {
  'use strict';
  const buttons = [...document.querySelectorAll('[data-demo-dose]')];
  function update(dose) {
    const water = Math.round(dose * 15);
    for (const button of buttons) button.setAttribute('aria-pressed', String(Number(button.dataset.demoDose) === dose));
    for (const [id, value] of [['demoDose',dose],['demoWater',water],['demoBloom',Math.round(dose * 40 / 15)],['demoMiddle',Math.round(water * 140 / 225)],['demoFinal',water]]) document.getElementById(id).textContent = value;
    document.getElementById('demoStatus').textContent = dose + ' grams coffee, ' + water + ' grams water.';
  }
  for (const button of buttons) button.addEventListener('click', () => update(Number(button.dataset.demoDose)));
  update(15);
})();
