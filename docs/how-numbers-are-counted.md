# How the numbers are counted

- A weekend is the Saturday and Sunday ending on a given Sunday, by each campus's own time zone.
- Church Metrics numbers each week (its "week reference"). The tools line those numbers up with dates using your own records, then count each week the way Church Metrics does, so a Saturday night service counts toward the Sunday after it. "Last year" means 52 weeks earlier, so it's always the same weekend of the year.
- By default it adds up every category whose kind is **Attendance**. If one of your categories already includes another (a "Total" that includes "Kids", say), pass the categories you want, or ask Claude to use only certain ones. The tool says which categories it added up.
- Special event services (Easter, Christmas Eve) count when Church Metrics marks them as replacing a regular service. Other events are left out and listed in the notes. Ask Claude to include all events if you want them counted.
- The total change counts only campuses with numbers on both weekends, so a campus that hasn't entered its numbers yet doesn't look like a drop. Trends flag weeks where fewer campuses reported, and period comparisons use weekly averages, so a missing week doesn't drag the average down.
- Goal progress compares only weeks that have both a goal and numbers.
- The typo check compares each number with the median for the same campus and category over the weeks before, and flags anything under 40% or over 2.5 times that.

If your numbers don't match what you see in Church Metrics, please [open an issue](https://github.com/secretfiredev/churchmetrics-mcp/issues) with what you expected. Leave out your API key and any personal details.
