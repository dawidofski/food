package app.fooddiary.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RectF
import android.graphics.Typeface
import app.fooddiary.R
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

private const val INK = "#271C30"
private const val YOLK = "#F5BC42"

/**
 * Draws a widget as the app draws the same things: its lettering, its dial and its bottle cap. A widget may only use the
 * phone's own lettering and simple shapes, so it is painted here and handed over as a picture of exactly its size.
 *
 * It has no background: the wallpaper shows through, and a soft shade right behind the drawing keeps it readable there.
 *
 * Everything is placed for a space of 352 by 188 (or 84) and scaled as one to the space there is; what is left over on the
 * longer side goes into the space between.
 */
class Picture(private val context: Context, private val whiteLetters: Boolean) {
    private val text = c(if (whiteLetters) "#FFFFFF" else INK)
    private val muted = c(if (whiteLetters) "#F1EDF3" else "#3F3249")
    private val track = c(if (whiteLetters) "#52FFFFFF" else "#42271C30")
    private val tick = c(if (whiteLetters) "#FFFFFF" else INK)
    private val protein = c(if (whiteLetters) "#A878C4" else "#7A4A94")
    private val meals = mapOf(
        "breakfast" to c(if (whiteLetters) "#c99212" else "#c48600"),
        "lunch" to c(if (whiteLetters) "#2f8f52" else "#1b6e3c"),
        "dinner" to c(if (whiteLetters) "#e36a9f" else "#e0508c"),
        "snack" to c(if (whiteLetters) "#4c8fdb" else "#3b78c9"),
        "earlier" to c("#978AA1"),
    )
    private lateinit var on: Canvas

    fun draw(strip: Boolean, width: Float, height: Float, density: Float, face: JSONObject?): Bitmap {
        val scale = scale(strip, width, height)
        val bitmap = Bitmap.createBitmap(max(1, (width * density).toInt()), max(1, (height * density).toInt()), Bitmap.Config.ARGB_8888)
        on = Canvas(bitmap).apply { scale(density * scale, density * scale) }
        val w = width / scale
        val h = height / scale
        when {
            face == null -> centred(context.getString(R.string.widget_empty), w / 2, h / 2 + 5, small(15f, text), w - 32)
            strip -> strip(w, h, face)
            else -> day(w, h, face)
        }
        shade(bitmap, density * scale)
        return bitmap
    }

    /** Puts a blurred copy of what was drawn behind it, dark behind white lettering and white behind dark. */
    private fun shade(bitmap: Bitmap, dot: Float) {
        // Twice close by, since thin lettering leaves little once blurred, and once wider and fainter.
        val shades = listOf(1.2f to 217, 1.2f to 217, 4f to 153).map { (blur, strength) ->
            val at = IntArray(2)
            Triple(bitmap.extractAlpha(Paint().apply { maskFilter = BlurMaskFilter(blur * dot, BlurMaskFilter.Blur.NORMAL) }, at), at, strength)
        }
        val under = Canvas(bitmap)
        for ((copy, at, strength) in shades) {
            under.drawBitmap(copy, at[0].toFloat(), at[1].toFloat(), Paint().apply {
                color = if (whiteLetters) Color.BLACK else Color.WHITE
                alpha = strength
                xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OVER)
            })
            copy.recycle()
        }
    }

    private fun day(w: Float, h: Float, f: JSONObject) {
        val more = h - 188f
        val dial = min((h - 54f) * 228f / 178f, w * 0.43f)
        val left = 16f
        dial(left, 14f + more / 2 - (dial - 150f) * 178f / 228f / 2, dial, f)
        centred("${f.getString("of")} kcal", left + dial / 2, h - 17.5f, small(12f, muted), dial + 8f)

        val x = left + dial + 16f
        val end = w - 16f
        val gap = more / 4
        row("Protein", f.getString("protein"), " of ${f.getString("proteinOf")} g", x, end, 28.5f)
        bar(x, 37f, end - x, 7f, listOf(protein to f.getDouble("proteinShare").toFloat()), 0f)
        row("Carbs", f.getString("carbs"), " g", x, end, 65.5f + gap)
        row("Fat", f.getString("fat"), " g", x, end, 96f + gap * 2)

        val y = h - 37f
        cap(x + 23f, y, 46f, f)
        val label = if (f.has("score")) "score" to "so far" else "no score" to "yet"
        on.drawText(label.first, x + 54f, y - 3.5f, small(12f, muted))
        on.drawText(label.second, x + 54f, y + 11f, small(12f, muted))
        on.drawCircle(end - 23f, y, 23f, fill(c(YOLK)))
        val plus = line(c(INK), 2.2f).apply { strokeCap = Paint.Cap.ROUND }
        on.drawLine(end - 30.3f, y, end - 15.7f, y, plus)
        on.drawLine(end - 23f, y - 7.3f, end - 23f, y + 7.3f, plus)
    }

    private fun strip(w: Float, h: Float, f: JSONObject) {
        val top = (h - 84f) / 2
        val x = 14f
        val end = w - 82f
        val main = figure(24f, text)
        on.drawText(f.getString("main"), x, top + 30.5f, main)
        val after = x + main.measureText(f.getString("main")) + 4f
        val of = small(12f, muted)
        val word = small(13f, text)
        val room = end - after - of.measureText(f.getString("of")) - 10f
        // A long wording needs the whole line; how much was eaten is then left to the bar.
        if (word.measureText(f.getString("word")) <= room) on.drawText(f.getString("of"), end - of.measureText(f.getString("of")), top + 30.5f, of)
        on.drawText(f.getString("word"), after, top + 30.5f, fit(f.getString("word"), word, end - after))
        bar(x, top + 44f, end - x, 9f, parts(f), goal(f))
        val texts = listOf(f.getString("protein") to "protein", f.getString("carbs") to "carbs", f.getString("fat") to "fat")
        val bold = lettering(12f, text, 700, 100)
        val widths = texts.map { (n, name) -> bold.measureText("$n g") + of.measureText(" $name") }
        val between = (end - x - widths.sum()) / 2
        var at = x
        texts.forEachIndexed { i, (n, name) ->
            on.drawText("$n g", at, top + 71.5f, bold)
            on.drawText(" $name", at + bold.measureText("$n g"), top + 71.5f, of)
            at += widths[i] + between
        }
        cap(w - 41f, h / 2, 54f, f)
    }

    private fun parts(f: JSONObject): List<Pair<Int, Float>> {
        val list = f.getJSONArray("parts")
        return (0 until list.length()).map { list.getJSONObject(it) }.map { (meals[it.getString("meal")] ?: muted) to it.getDouble("share").toFloat() }
    }

    private fun goal(f: JSONObject): Float = f.optDouble("goalAt", 0.0).toFloat()

    /** The kitchen scale of the diary's first page, from a drawing 228 wide and 178 high. */
    private fun dial(x: Float, y: Float, width: Float, f: JSONObject) {
        val k = width / 228f
        val cx = x + 114f * k
        val cy = y + 114f * k
        fun at(deg: Float, r: Float) = Pair(cx + r * k * cos(deg * PI / 180).toFloat(), cy + r * k * sin(deg * PI / 180).toFloat())
        for (i in 0..40) {
            val long = i % 10 == 0
            val (ax, ay) = at(150f + i * 6, 87f)
            val (bx, by) = at(150f + i * 6, if (long) 77f else 82f)
            on.drawLine(ax, ay, bx, by, line(tick, (if (long) 2.5f else 1.5f) * k).apply { alpha = if (long) 190 else 120 })
        }
        val circle = RectF(cx - 104f * k, cy - 104f * k, cx + 104f * k, cy + 104f * k)
        on.drawArc(circle, 150f, 240f, false, line(track, 20f * k))
        var from = 0f
        for ((colour, share) in parts(f)) {
            on.drawArc(circle, 150f + from * 240f, max(0f, share * 240f - if (share > 0.015f) 1.4f else 0f), false, line(colour, 20f * k))
            from += share
        }
        if (goal(f) > 0) {
            val (ax, ay) = at(150f + goal(f) * 240f, 91f)
            val (bx, by) = at(150f + goal(f) * 240f, 117f)
            on.drawLine(ax, ay, bx, by, line(text, 3f * k))
        }
        centred(f.getString("main"), cx, cy + 8f * k, figure(50f * k, text), 138f * k)
        val word = small(19f * k, muted)
        val lines = twoLines(f.getString("word"), word, 132f * k)
        lines.forEachIndexed { i, s -> centred(s, cx, cy + (32f + i * 21f) * k, word, 150f * k) }
    }

    /** Broken once, as evenly as it goes, when it is too long for one line. */
    private fun twoLines(s: String, p: Paint, room: Float): List<String> {
        if (p.measureText(s) <= room) return listOf(s)
        val cut = s.indices.filter { s[it] == ' ' }.minByOrNull { kotlin.math.abs(it - s.length / 2) } ?: return listOf(s)
        return listOf(s.substring(0, cut), s.substring(cut + 1))
    }

    private fun row(name: String, value: String, of: String, x: Float, end: Float, y: Float) {
        val quiet = small(13f, muted)
        val loud = figure(16f, text)
        val start = end - quiet.measureText(of)
        on.drawText(name, x, y, quiet)
        on.drawText(of, start, y, quiet)
        on.drawText(value, start - loud.measureText(value), y, loud)
    }

    private fun bar(x: Float, y: Float, width: Float, height: Float, parts: List<Pair<Int, Float>>, goal: Float) {
        on.save()
        on.clipPath(Path().apply { addRoundRect(RectF(x, y, x + width, y + height), height / 2, height / 2, Path.Direction.CW) })
        on.drawRect(x, y, x + width, y + height, fill(track))
        var from = x
        for ((colour, share) in parts) {
            val to = from + width * share.coerceIn(0f, 1f)
            on.drawRect(from, y, if (parts.size > 1) max(from, to - 2f) else to, y + height, fill(colour))
            from = to
        }
        on.restore()
        if (goal > 0) on.drawRect(x + width * goal - 1f, y - 2f, x + width * goal + 1f, y + height + 2f, fill(text))
    }

    /** The bottle cap the badges are made of, with the day's score on it. */
    private fun cap(cx: Float, cy: Float, size: Float, f: JSONObject) {
        val k = size / 64f
        val path = Path()
        for (i in 0 until 36) {
            val r = (if (i % 2 == 0) 30f else 26.5f) * k
            val a = i / 36f * 2 * PI
            val px = cx + r * cos(a).toFloat()
            val py = cy + r * sin(a).toFloat()
            if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
        }
        path.close()
        on.drawPath(path, fill(c(YOLK)).apply { style = Paint.Style.FILL_AND_STROKE; strokeWidth = 3f * k; strokeJoin = Paint.Join.ROUND })
        on.drawCircle(cx, cy, 22f * k, line(c(INK), 1.5f * k))
        val score = if (f.has("score")) f.getInt("score").toString() else "–"
        centred(score, cx, cy + 8f * k, figure(22f * k, c(INK)), 38f * k)
    }

    private fun centred(s: String, x: Float, y: Float, p: Paint, room: Float) {
        val q = fit(s, p, room)
        on.drawText(s, x - q.measureText(s) / 2, y, q)
    }

    /** Smaller lettering rather than words that run over. */
    private fun fit(s: String, p: Paint, room: Float): Paint {
        val wide = p.measureText(s)
        return if (wide <= room) p else Paint(p).apply { textSize = p.textSize * room / wide }
    }

    private fun figure(size: Float, colour: Int) = lettering(size, colour, 700, 118).apply { letterSpacing = -0.015f }
    private fun small(size: Float, colour: Int) = lettering(size, colour, 500, 100)

    private fun lettering(size: Float, colour: Int, weight: Int, width: Int) = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
        typeface = faces.getOrPut(weight to width) { Typeface.Builder(context.assets, "archivo.ttf").setFontVariationSettings("'wght' $weight, 'wdth' $width").build() ?: Typeface.DEFAULT }
        textSize = size
        color = colour
        fontFeatureSettings = "tnum"
    }

    private fun fill(colour: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colour }
    private fun line(colour: Int, width: Float) = fill(colour).apply { style = Paint.Style.STROKE; strokeWidth = width }
    private fun c(hex: String) = Color.parseColor(hex)

    companion object {
        /** How much larger or smaller than the space it was drawn for. */
        fun scale(strip: Boolean, width: Float, height: Float): Float = min(width / 352f, height / (if (strip) 84f else 188f)).coerceIn(0.4f, 1.7f)
        private val faces = ConcurrentHashMap<Pair<Int, Int>, Typeface>()
    }
}
