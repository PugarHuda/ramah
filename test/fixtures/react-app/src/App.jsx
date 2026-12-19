import React from 'react';
import { TeamCard } from './components/Card.jsx';
import { MenuCard } from './components/Menu.jsx';
export default function App() {
  return (
    <main>
      <h1>Harbour Café</h1>
      <TeamCard />
      <MenuCard />
      <form action="/subscribe">
        <input type="email" name="newsletter_email" id="newsletter" />
        <button type="submit">Join</button>
      </form>
      <p className="muted">Open daily 7am to 3pm</p>
    </main>
  );
}
