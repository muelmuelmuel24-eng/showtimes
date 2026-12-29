# Showtimes

A personal movie showtimes page for nine Atlanta-area theaters, hosted on GitHub Pages.

## Setup
1. **Settings > Pages > Source**: choose **GitHub Actions**.
2. **Settings > Secrets and variables > Actions > New repository secret**, one for each key:
   - `SHOWTIMES_TOKEN`: from https://showtimes-api.com/api_tokens
   - `TMDB_TOKEN`: from https://www.themoviedb.org/settings/api (the API key or the read access token)
   - `OMDB_KEY`: from https://www.omdbapi.com/apikey.aspx, adds Rotten Tomatoes and Metacritic scores
   - `SERPAPI_KEY`: from https://serpapi.com/manage-api-key, adds premium formats at the AMCs and times at the Tara and Plaza
3. **Actions > Update showtimes > Run workflow**.

It then updates every morning, with backup times in case GitHub skips one. The free showtimes plan allows 200 requests a week, and the update stays under that, so avoid running it by hand often.

## Changing theaters
Edit `theaters.json`, then run the workflow with "Look again" ticked. `place` is the theater's Google place ID. `screens` names a Regal's premium auditoriums by number.

## Files
- `site/`: the page and its data
- `scripts/update.mjs`: the daily update
- `scripts/sample.mjs`: made-up data for trying the layout
