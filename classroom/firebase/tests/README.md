# Live-classroom tests

Run from a folder that has the test tools installed:

    npm install firebase-tools@15.37.0 @firebase/rules-unit-testing@6.0.0 firebase@13.3.0
    cp ../firebase.json ../database.rules.json .      # emulator settings and rules
    npx firebase emulators:start --project demo-uacb604 --only auth,database

Then, in another terminal:

- `node rules.test.mjs ../database.rules.json`: 107 security-rule checks (admin, approved teachers, requesters, students, visible lectures, uploaded slides, ending a class).
- Serve the site (e.g. `python3 -m http.server 8611` in the course folder), then `python3 simclass.py http://localhost:8611/`: a simulated class on the cloud backend (emulator): admin + a second teacher who requests access and is approved, and 3 students, lectures switched on one by one, ending a class, and a teacher uploading a PDF that students follow, PDF downloads for teachers and students (69 checks).
- `python3 classroom/server.py --port 8612 --key testkey`, then `python3 simserver.py http://localhost:8612/`: the same class on the laptop server (27 checks).
