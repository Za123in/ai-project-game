# Ungli

A hand-tracking game for my AI course. The webcam finds my index finger (MediaPipe Hand Landmarker, 21 points per hand) and I slice fruit in the air.

## Run it on your computer
Camera access needs `localhost` or https. In this folder run:

    python -m http.server 8000

then open http://localhost:8000

## Push to GitHub
    git init
    git add .
    git commit -m "Ungli: first version"
    git branch -M main
    git remote add origin https://github.com/YOUR-USERNAME/ungli.git
    git push -u origin main

## Deploy on Vercel
1. On vercel.com choose Add New > Project and import the GitHub repo.
2. Framework preset: Other. Leave build settings empty and press Deploy.
3. Project Settings > Domains > add your Spaceship domain. Vercel shows the exact DNS records.
4. In Spaceship open the domain's DNS settings and add those records (usually an A record for the root and a CNAME for www).
