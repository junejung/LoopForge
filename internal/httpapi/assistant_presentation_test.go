package httpapi

import "testing"

func TestAssistantPresentationPageCountIncludesCover(t *testing.T) {
	slides := "```slides\n# Cover\n\n---\n\n# Prep\n\n---\n\n# Method\n\n---\n\n# Notes\n```"
	// i18n:zh-fixture — Chinese page-count requests must keep working next to the English ones.
	for _, request := range []string{"帮我做三页 PPT", "总共3页，不另加封面", "make a 3-page deck", "3 slides in total, no extra cover"} {
		want, got := assistantPresentationPageMismatch(slides, request)
		if want != 3 || got != 4 {
			t.Fatalf("page mismatch lost: %d %d", want, got)
		}
	}
	// i18n:zh-fixture
	if want, _ := assistantPresentationPageMismatch(slides, "做四页 PPT"); want != 0 {
		t.Fatal("valid pages rejected")
	}
	// i18n:zh-fixture
	if want, _ := assistantPresentationPageMismatch("```html\n<p>3页</p>\n```", "做3页网页"); want != 0 {
		t.Fatal("HTML was treated as slides")
	}
	// i18n:zh-fixture
	for _, request := range []string{"修改第2页的标题", "把第二页换成图片", "修改第 2 页，不改变其他内容", "edit slide 2", "change the title on page 2"} {
		if want, _ := assistantPresentationPageMismatch(slides, request); want != 0 {
			t.Fatal("editing a page was treated as changing the page count")
		}
	}
	// i18n:zh-fixture
	for _, request := range []string{"从5页缩减为4页，修改第2页标题", "cut it from 5 slides down to 4 slides"} {
		if want, _ := assistantPresentationPageMismatch(slides, request); want != 0 {
			t.Fatal("the revised total page count was ignored")
		}
	}
}
