# ለውጡን በ Termux Commit እና Push ማድረግ

1. ዚፑን ከፍተህ ፋይሎቹን በድሮው repo ላይ ተካ፦
```
cd ~
unzip -o ~/storage/downloads/King_Bingo04-fixed.zip
cd ~/<የ repo ፎልደርህ ስም>
cp -r ~/King_Bingo04-main/. .
git status
```
2. Commit፦
```
git add .
git commit -m "New game room design, 4/5 winning patterns, auto win, chat keyboard"
```
3. Push (መጀመሪያ GitHub ላይ ያለውን አምጣ)፦
```
git pull --rebase origin main
git push origin main
```
Password ሲጠይቅ Personal Access Token አስገባ። `git push --force` አትጠቀም።
