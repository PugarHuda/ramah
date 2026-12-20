<?php get_header(); ?>
<main>
  <h1><?php bloginfo('name'); ?></h1>
  <form class="newsletter" action="/subscribe">
    <input type="email" name="newsletter_email" id="newsletter">
    <button type="submit">Join</button>
  </form>
</main>
<?php wp_footer(); ?>
</body>
</html>
