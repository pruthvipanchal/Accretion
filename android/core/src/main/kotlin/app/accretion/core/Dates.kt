package app.accretion.core

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/** A civil date as days since 1970-01-01, like in web/src/engine/date.ts. */
typealias Day = Int

fun parseDay(date: String): Day = LocalDate.parse(date).toEpochDay().toInt()

fun formatDay(day: Day): String = LocalDate.ofEpochDay(day.toLong()).toString()

private fun date(day: Day): LocalDate = LocalDate.ofEpochDay(day.toLong())

/** 0 = Sunday … 6 = Saturday. */
fun weekday(day: Day): Int = date(day).dayOfWeek.let { if (it == DayOfWeek.SUNDAY) 0 else it.value }

fun weekStartOf(day: Day, weekStart: Int): Day = day - (weekday(day) - weekStart + 7) % 7

fun monthStart(day: Day): Day = date(day).withDayOfMonth(1).toEpochDay().toInt()

fun nextMonthStart(day: Day): Day = date(day).withDayOfMonth(1).plusMonths(1).toEpochDay().toInt()

/** An instant as the wearer sees it. */
fun moment(now: Long, zone: ZoneId = ZoneId.systemDefault()): Moment {
    val local = LocalDateTime.ofInstant(Instant.ofEpochMilli(now), zone)
    return Moment(now, local.toLocalDate().toString(), local.hour * 60 + local.minute)
}

/** Minutes of local time since 1970-01-01: easy to compare, and blind to time zones. */
typealias Stamp = Long

private const val DAY = 24 * 60

val Moment.stamp: Stamp get() = stampOf(parseDay(date), minute)

fun stampOf(day: Day, minute: Int): Stamp = day.toLong() * DAY + minute

fun Stamp.day(): Day = Math.floorDiv(this, DAY.toLong()).toInt()

fun Stamp.minute(): Int = Math.floorMod(this, DAY.toLong()).toInt()

/** When a clock on the wall shows that time, in milliseconds. */
fun Stamp.toInstant(zone: ZoneId = ZoneId.systemDefault()): Long =
    LocalDate.ofEpochDay(day().toLong()).atTime(minute() / 60, minute() % 60).atZone(zone).toInstant().toEpochMilli()
