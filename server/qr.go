package main

import (
	"errors"
	"strconv"
	"strings"
)

// A QR code of some text, as a picture. It is here for one thing, the address an authenticator app is
// given (see otp.go), so it does only what that needs: text as bytes, error correction level M, and the
// sizes up to version 20, which hold 666 bytes. It follows ISO/IEC 18004 and is written on nothing but
// the standard library; qr_test.go holds codes made by another program to check it against.

// One version's blocks at level M: the check bytes of each block, and how many blocks there are.
var qrBlocksM = [21][2]int{
	{}, {10, 1}, {16, 1}, {26, 1}, {18, 2}, {24, 2}, {16, 4}, {18, 4}, {22, 4}, {22, 5}, {26, 5},
	{30, 5}, {22, 8}, {22, 9}, {24, 9}, {24, 10}, {28, 10}, {28, 11}, {26, 13}, {26, 14}, {26, 16},
}

var errQRTooLong = errors.New("too long for a QR code")

// qrRawModules is how many modules of a version carry data: all of them less the fixed patterns.
func qrRawModules(version int) int {
	result := (16*version+128)*version + 64
	if version >= 2 {
		align := version/7 + 2
		result -= (25*align-10)*align - 55
		if version >= 7 {
			result -= 36
		}
	}
	return result
}

// qrDataBytes is how many bytes of data a version holds at level M.
func qrDataBytes(version int) int {
	return qrRawModules(version)/8 - qrBlocksM[version][0]*qrBlocksM[version][1]
}

// Arithmetic in the field of 256 elements that the check bytes are worked out in.
func qrMultiply(x, y byte) byte {
	z := 0
	for i := 7; i >= 0; i-- {
		z = (z << 1) ^ ((z >> 7) * 0x11D)
		z ^= int((y>>uint(i))&1) * int(x)
	}
	return byte(z)
}

// qrDivisor is the polynomial that data is divided by to give so many check bytes.
func qrDivisor(degree int) []byte {
	result := make([]byte, degree)
	result[degree-1] = 1
	root := byte(1)
	for i := 0; i < degree; i++ {
		for j := range result {
			result[j] = qrMultiply(result[j], root)
			if j+1 < len(result) {
				result[j] ^= result[j+1]
			}
		}
		root = qrMultiply(root, 2)
	}
	return result
}

func qrRemainder(data, divisor []byte) []byte {
	result := make([]byte, len(divisor))
	for _, b := range data {
		factor := b ^ result[0]
		copy(result, result[1:])
		result[len(result)-1] = 0
		for i, d := range divisor {
			result[i] ^= qrMultiply(d, factor)
		}
	}
	return result
}

// qrCode is the modules of a code: true is dark. Which pattern of the eight is laid over the data is
// chosen as the standard says, by which leaves the code easiest to read, unless one is asked for (0 to 7).
type qrCode struct {
	size     int
	dark     [][]bool
	function [][]bool // The modules that are fixed patterns, not data.
}

func newQR(text string, askedMask int) (*qrCode, error) {
	data := []byte(text)

	// The smallest version that holds it: four bits to say "bytes", the count, the bytes.
	version, countBits := 0, 0
	for v := 1; v <= 20; v++ {
		countBits = 8
		if v >= 10 {
			countBits = 16
		}
		if 4+countBits+8*len(data) <= 8*qrDataBytes(v) {
			version = v
			break
		}
	}
	if version == 0 {
		return nil, errQRTooLong
	}

	// The data as bits, ended and filled out to the version's length.
	capacity := qrDataBytes(version)
	bits := make([]bool, 0, 8*capacity)
	push := func(value, count int) {
		for i := count - 1; i >= 0; i-- {
			bits = append(bits, (value>>uint(i))&1 == 1)
		}
	}
	push(4, 4)
	push(len(data), countBits)
	for _, b := range data {
		push(int(b), 8)
	}
	for i := 0; i < 4 && len(bits) < 8*capacity; i++ {
		bits = append(bits, false)
	}
	for len(bits)%8 != 0 {
		bits = append(bits, false)
	}
	for pad := 0xEC; len(bits) < 8*capacity; pad ^= 0xEC ^ 0x11 {
		push(pad, 8)
	}
	words := make([]byte, len(bits)/8)
	for i, bit := range bits {
		if bit {
			words[i/8] |= 0x80 >> uint(i%8)
		}
	}

	// Cut into blocks, each with its check bytes, and dealt out a byte from each in turn.
	checkLen, blockCount := qrBlocksM[version][0], qrBlocksM[version][1]
	raw := qrRawModules(version) / 8
	shortBlocks := blockCount - raw%blockCount
	shortLen := raw/blockCount - checkLen
	divisor := qrDivisor(checkLen)
	blocks := make([][]byte, blockCount)
	checks := make([][]byte, blockCount)
	for i, at := 0, 0; i < blockCount; i++ {
		length := shortLen
		if i >= shortBlocks {
			length++
		}
		blocks[i] = words[at : at+length]
		checks[i] = qrRemainder(blocks[i], divisor)
		at += length
	}
	all := make([]byte, 0, raw)
	for i := 0; i <= shortLen; i++ {
		for j, block := range blocks {
			if i < len(block) {
				all = append(all, blocks[j][i])
			}
		}
	}
	for i := 0; i < checkLen; i++ {
		for _, check := range checks {
			all = append(all, check[i])
		}
	}

	q := &qrCode{size: version*4 + 17}
	q.dark = make([][]bool, q.size)
	q.function = make([][]bool, q.size)
	for i := range q.dark {
		q.dark[i] = make([]bool, q.size)
		q.function[i] = make([]bool, q.size)
	}
	q.drawFixed(version)
	q.drawData(all)

	mask := askedMask
	if mask < 0 || mask > 7 {
		least := -1
		for m := 0; m < 8; m++ {
			q.applyMask(m)
			q.drawFormat(m)
			if penalty := q.penalty(); least < 0 || penalty < least {
				mask, least = m, penalty
			}
			q.applyMask(m) // Laying the same pattern over it again takes it off.
		}
	}
	q.applyMask(mask)
	q.drawFormat(mask)
	return q, nil
}

func (q *qrCode) set(x, y int, dark bool) {
	q.dark[y][x] = dark
	q.function[y][x] = true
}

func (q *qrCode) drawFixed(version int) {
	// The timing lines.
	for i := 0; i < q.size; i++ {
		q.set(6, i, i%2 == 0)
		q.set(i, 6, i%2 == 0)
	}

	// The three corner squares, each with its light border.
	for _, centre := range [][2]int{{3, 3}, {q.size - 4, 3}, {3, q.size - 4}} {
		for dy := -4; dy <= 4; dy++ {
			for dx := -4; dx <= 4; dx++ {
				x, y := centre[0]+dx, centre[1]+dy
				if x < 0 || x >= q.size || y < 0 || y >= q.size {
					continue
				}
				dist := max(abs(dx), abs(dy))
				q.set(x, y, dist != 2 && dist != 4)
			}
		}
	}

	// The small squares.
	if version >= 2 {
		count := version/7 + 2
		step := (version*4 + count*2 + 1) / (count*2 - 2) * 2
		places := make([]int, count)
		places[0] = 6
		for i, at := count-1, q.size-7; i >= 1; i, at = i-1, at-step {
			places[i] = at
		}
		for i, x := range places {
			for j, y := range places {
				// Not where a corner square is.
				if (i == 0 && j == 0) || (i == 0 && j == count-1) || (i == count-1 && j == 0) {
					continue
				}
				for dy := -2; dy <= 2; dy++ {
					for dx := -2; dx <= 2; dx++ {
						q.set(x+dx, y+dy, max(abs(dx), abs(dy)) != 1)
					}
				}
			}
		}
	}

	// Room for the format, which is drawn once the pattern is chosen, and the version's number.
	q.drawFormat(0)
	if version >= 7 {
		rem := version
		for i := 0; i < 12; i++ {
			rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
		}
		bits := version<<12 | rem
		for i := 0; i < 18; i++ {
			bit := (bits>>uint(i))&1 == 1
			a, b := q.size-11+i%3, i/3
			q.set(a, b, bit)
			q.set(b, a, bit)
		}
	}
}

// drawFormat writes which level of error correction (M) and which pattern the code has, twice over.
func (q *qrCode) drawFormat(mask int) {
	data := mask // Level M is 00, before the pattern's three bits.
	rem := data
	for i := 0; i < 10; i++ {
		rem = (rem << 1) ^ ((rem >> 9) * 0x537)
	}
	bits := (data<<10 | rem) ^ 0x5412
	bit := func(i int) bool { return (bits>>uint(i))&1 == 1 }

	for i := 0; i <= 5; i++ {
		q.set(8, i, bit(i))
	}
	q.set(8, 7, bit(6))
	q.set(8, 8, bit(7))
	q.set(7, 8, bit(8))
	for i := 9; i < 15; i++ {
		q.set(14-i, 8, bit(i))
	}

	for i := 0; i < 8; i++ {
		q.set(q.size-1-i, 8, bit(i))
	}
	for i := 8; i < 15; i++ {
		q.set(8, q.size-15+i, bit(i))
	}
	q.set(8, q.size-8, true)
}

// drawData lays the bytes out in the modules that are free, in columns two wide from the right, up and down.
func (q *qrCode) drawData(data []byte) {
	i := 0
	for right := q.size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for vert := 0; vert < q.size; vert++ {
			for j := 0; j < 2; j++ {
				x := right - j
				upward := (right+1)&2 == 0
				y := vert
				if upward {
					y = q.size - 1 - vert
				}
				if !q.function[y][x] && i < len(data)*8 {
					q.dark[y][x] = (data[i/8]>>uint(7-i%8))&1 == 1
					i++
				}
			}
		}
	}
}

func (q *qrCode) applyMask(mask int) {
	for y := 0; y < q.size; y++ {
		for x := 0; x < q.size; x++ {
			if q.function[y][x] {
				continue
			}
			var invert bool
			switch mask {
			case 0:
				invert = (x+y)%2 == 0
			case 1:
				invert = y%2 == 0
			case 2:
				invert = x%3 == 0
			case 3:
				invert = (x+y)%3 == 0
			case 4:
				invert = (x/3+y/2)%2 == 0
			case 5:
				invert = x*y%2+x*y%3 == 0
			case 6:
				invert = (x*y%2+x*y%3)%2 == 0
			case 7:
				invert = ((x+y)%2+x*y%3)%2 == 0
			}
			if invert {
				q.dark[y][x] = !q.dark[y][x]
			}
		}
	}
}

// penalty scores how hard a code is to read: the standard's four rules. Lower is better.
func (q *qrCode) penalty() int {
	result := 0
	line := func(at func(i int) bool) {
		// Runs of one colour of five or more, and the corner squares' 1:1:3:1:1 look-alikes.
		run, colour := 0, false
		history := 0 // The last eleven modules as bits, with light ones before the edge.
		for i := 0; i < q.size; i++ {
			if c := at(i); i > 0 && c == colour {
				run++
				if run == 5 {
					result += 3
				} else if run > 5 {
					result++
				}
			} else {
				run, colour = 1, c
			}
		}
		for i := -4; i < q.size+4; i++ {
			history = (history << 1) & 0x7FF
			if i >= 0 && i < q.size && at(i) {
				history |= 1
			}
			if i >= 6 && (history == 0x05D || history == 0x5D0) { // 00001011101 or 10111010000
				result += 40
			}
		}
	}
	for y := 0; y < q.size; y++ {
		y := y
		line(func(x int) bool { return q.dark[y][x] })
	}
	for x := 0; x < q.size; x++ {
		x := x
		line(func(y int) bool { return q.dark[y][x] })
	}

	// Squares of four of one colour.
	for y := 0; y < q.size-1; y++ {
		for x := 0; x < q.size-1; x++ {
			c := q.dark[y][x]
			if c == q.dark[y][x+1] && c == q.dark[y+1][x] && c == q.dark[y+1][x+1] {
				result += 3
			}
		}
	}

	// How far from half of it is dark.
	dark := 0
	for _, row := range q.dark {
		for _, c := range row {
			if c {
				dark++
			}
		}
	}
	total := q.size * q.size
	// (An exact half cannot be: the count of modules is odd.)
	result += (abs(dark*20-total*10)+total-1)/total*10 - 10
	return result
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

// svg is the code as a picture: dark modules on white, with the standard's light border of four all round.
func (q *qrCode) svg() string {
	const border = 4
	var path strings.Builder
	for y, row := range q.dark {
		for x, dark := range row {
			if dark {
				path.WriteString("M" + strconv.Itoa(x+border) + " " + strconv.Itoa(y+border) + "h1v1h-1z")
			}
		}
	}
	side := strconv.Itoa(q.size + 2*border)
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ` + side + ` ` + side + `" shape-rendering="crispEdges">` +
		`<rect width="100%" height="100%" fill="#fff"/><path d="` + path.String() + `" fill="#000"/></svg>`
}

// rows is the code as text, a line a row, "#" for dark and "." for light: for the tests.
func (q *qrCode) rows() []string {
	out := make([]string, q.size)
	for y, row := range q.dark {
		var line strings.Builder
		for _, dark := range row {
			if dark {
				line.WriteByte('#')
			} else {
				line.WriteByte('.')
			}
		}
		out[y] = line.String()
	}
	return out
}
