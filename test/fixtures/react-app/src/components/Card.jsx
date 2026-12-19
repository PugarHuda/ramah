import React from 'react';
export function TeamCard() {
  return (
    <section className="card">
      <h2>Our team</h2>
      <img src="/photo.png" className="card-img" width="160" height="100" />
      <a href="/team" className="card-link"><svg width="16" height="16"><path d="M0 0h16v2H0z" /></svg></a>
    </section>
  );
}
