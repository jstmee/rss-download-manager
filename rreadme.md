How to watch background RSS activity
Open another CMD window in your project directory.

Run:
type logs\rss.log


This displays the existing log contents.

However, if you want to watch new logs appear in real time, use:
powershell -NoProfile -Command "Get-Content 'logs/rss.log' -Tail 30 -Wait"


This is particularly useful because you can now have two separate terminal windows.