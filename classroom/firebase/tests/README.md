# Live-classroom tests

Run from a folder that has the test tools installed:

    npm install firebase-tools@15.37.0 @firebase/rules-unit-testing@6.0.0 firebase@13.3.0
    cp ../firebase.json ../database.rules.json .      # emulator settings and rules
    npx firebase emulators:start --project demo-uacb604 --only auth,database

Then, in another terminal:

- `node rules.test.mjs ../database.rules.json`: 33 security-rule checks.
- Serve the site (e.g. `python3 -m http.server 8611` in the course folder), then `python3 simclass.py http://localhost:8611/`: a simulated class of 1 teacher and 3 students on the cloud backend (emulator).
- `python3 classroom/server.py --port 8612 --key testkey`, then `python3 simserver.py http://localhost:8612/`: the same class on the laptop server.
